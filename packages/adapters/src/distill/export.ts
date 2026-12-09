import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { MessageBlock } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { isPartialReplyClientNonce, storedMessageBlocks } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { messageBlocksText } from "../runs/assembly/run-replies.prompt.js";
import { isUserProgressClientNonce } from "../runs/lifecycle/user-progress.js";

/** The Grok-box index kept at most this many characters per entry; bundles mark the cut. */
const MAX_MESSAGE_CHARS = 20_000;
const PAGE_SIZE = 2_000;
const MAX_PAGES_PER_BOT = 50;
const ATTACHMENT_KINDS = new Set(["image", "file"]);

export interface DistillExportSummary {
  day: string;
  bots: number;
  messages: number;
  spaces: number;
  dir: string;
}

type BundleEntry = {
  id: string;
  seq: number;
  role: string;
  author: string | null;
  at: string;
  text: string;
  truncated: boolean;
  attachments: string[];
};

function attachmentNames(blocks: readonly MessageBlock[]): string[] {
  const names: string[] = [];
  for (const block of blocks) {
    if (!ATTACHMENT_KINDS.has(block.kind)) continue;
    const name = (block as { name?: unknown }).name;
    names.push(typeof name === "string" && name ? name : block.kind);
  }
  return names;
}

/** Writes atomically enough for a reader that opens the finished name: tmp then rename. */
async function writeJsonAtomic(target: string, value: unknown): Promise<void> {
  const tmp = `${target}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(tmp, target);
}

/**
 * The privileged half of daily distillation: read each bot's direct thread past its cursor,
 * decrypt through the normal client path, and leave plaintext bundles plus a manifest under a
 * per-Space subtree. Sandboxes mount only their own Space's subtree read-only (C3 isolation),
 * so work and personal corpora never mix. Distillation itself stays with the bots, so prompt
 * changes never need a redeploy. Runs as system; holds no tenant session.
 */
export async function runDistillExport(
  prisma: PrismaClient,
  input: { day: string; dropDir: string },
): Promise<DistillExportSummary> {
  const logger = getLogger();
  const bots = await prisma.bot.findMany({ select: { id: true, name: true, spaceId: true } });
  type SpaceBot = {
    botId: string;
    name: string;
    spaceId: string;
    messages: number;
    truncated: number;
    from: string | null;
    to: string | null;
    file: string;
  };
  // C3 isolation: one subtree per Space; sandboxes only ever mount their own Space's subtree.
  const spaceBots = new Map<string, SpaceBot[]>();
  let total = 0;
  for (const bot of bots) {
    const thread = await prisma.thread.findUnique({
      where: { botId: bot.id },
      select: { id: true },
    });
    if (!thread) continue;
    const dayDir = path.join(input.dropDir, bot.spaceId, input.day);
    await mkdir(dayDir, { recursive: true });
    const cursor = await prisma.distillCursor.findUnique({ where: { botId: bot.id } });
    const entries: BundleEntry[] = [];
    let after = cursor?.afterCreatedAt ?? null;
    let afterId = cursor?.afterId ?? null;
    for (let page = 0; page < MAX_PAGES_PER_BOT; page += 1) {
      const rows = await prisma.message.findMany({
        where: {
          threadId: thread.id,
          role: { in: ["user", "bot"] },
          ...(after
            ? {
                OR: [
                  { createdAt: { gt: after } },
                  { createdAt: after, id: { gt: afterId ?? "" } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: PAGE_SIZE,
        select: {
          id: true,
          seq: true,
          role: true,
          blocks: true,
          botId: true,
          authorUserId: true,
          clientNonce: true,
          createdAt: true,
        },
      });
      if (rows.length === 0) break;
      for (const row of rows) {
        after = row.createdAt;
        afterId = row.id;
        if (isPartialReplyClientNonce(row.clientNonce)) continue;
        if (isUserProgressClientNonce(row.clientNonce)) continue;
        const blocks = storedMessageBlocks(row);
        const attachments = attachmentNames(blocks);
        const full = messageBlocksText(blocks);
        // The box index dropped entries with no body; keep that rule so bots see the same corpus.
        if (!full.trim() && attachments.length === 0) continue;
        const truncated = full.length > MAX_MESSAGE_CHARS;
        entries.push({
          id: row.id,
          seq: row.seq,
          role: row.role,
          author: row.role === "user" ? row.authorUserId : row.botId,
          at: row.createdAt.toISOString(),
          text: truncated ? full.slice(0, MAX_MESSAGE_CHARS) : full,
          truncated,
          attachments,
        });
      }
      if (rows.length < PAGE_SIZE) break;
    }
    const file = `${bot.id}.jsonl`;
    const tmp = path.join(dayDir, `${file}.tmp`);
    await writeFile(tmp, entries.map((entry) => JSON.stringify(entry)).join("\n") + (entries.length ? "\n" : ""), "utf8");
    await rename(tmp, path.join(dayDir, file));
    if (after) {
      await prisma.distillCursor.upsert({
        where: { botId: bot.id },
        create: { botId: bot.id, spaceId: bot.spaceId, afterCreatedAt: after, afterId },
        update: { spaceId: bot.spaceId, afterCreatedAt: after, afterId },
      });
    }
    total += entries.length;
    const list = spaceBots.get(bot.spaceId) ?? [];
    list.push({
      botId: bot.id,
      name: bot.name,
      spaceId: bot.spaceId,
      messages: entries.length,
      truncated: entries.filter((entry) => entry.truncated).length,
      from: entries[0]?.at ?? null,
      to: entries[entries.length - 1]?.at ?? null,
      file,
    });
    spaceBots.set(bot.spaceId, list);
  }
  const generatedAt = new Date().toISOString();
  for (const [spaceId, list] of spaceBots) {
    const spaceDir = path.join(input.dropDir, spaceId);
    await writeJsonAtomic(path.join(spaceDir, input.day, "manifest.json"), {
      day: input.day,
      generatedAt,
      bots: list,
      messages: list.reduce((sum, entry) => sum + entry.messages, 0),
    });
    await writeJsonAtomic(path.join(spaceDir, "latest.json"), {
      day: input.day,
      generatedAt,
      manifest: `${input.day}/manifest.json`,
    });
  }
  await prisma.distillState.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", lastExportAt: new Date(), lastExportDay: input.day },
    update: { lastExportAt: new Date(), lastExportDay: input.day },
  });
  logger.info("distill export written", {
    "distill.day": input.day,
    "distill.bots": totalBots(spaceBots),
    "distill.spaces": spaceBots.size,
    "distill.messages": total,
    "distill.dir": input.dropDir,
  });
  return {
    day: input.day,
    bots: totalBots(spaceBots),
    messages: total,
    spaces: spaceBots.size,
    dir: input.dropDir,
  };
}

function totalBots(spaceBots: Map<string, { messages: number }[]>): number {
  let n = 0;
  for (const list of spaceBots.values()) n += list.length;
  return n;
}