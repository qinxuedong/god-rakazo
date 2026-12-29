import type { JobPublisher } from "@rakazo/adapter-kit";
import { distillExportJob } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";

/** Beijing 03:00 by default: the day's conversations are in, the bots' routines run after. */
const DEFAULT_HOUR_UTC = 19;

function exportHour(): number {
  const raw = Number(process.env.DISTILL_EXPORT_HOUR_UTC ?? DEFAULT_HOUR_UTC);
  return Number.isInteger(raw) && raw >= 0 && raw <= 23 ? raw : DEFAULT_HOUR_UTC;
}

function nextRunAfter(now: Date, hour: number): Date {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, 0, 0),
  );
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

/**
 * Schedules one export per day. Advancing nextRunAt at enqueue time keeps a failing job on the
 * queue's own retries instead of letting every tick pile on a second copy; the replaceKey dedups
 * the day anyway. Disabled deployments never read or write the state table.
 */
export function createDistillExportReconciler(deps: {
  prisma: PrismaClient;
  jobs: JobPublisher;
}): () => Promise<void> {
  return async () => {
    if (process.env.DISTILL_EXPORT_ENABLED !== "true") return;
    const now = new Date();
    const state = await deps.prisma.distillState.findUnique({ where: { id: "singleton" } });
    if (state?.nextRunAt && state.nextRunAt > now) return;
    const day = now.toISOString().slice(0, 10);
    await deps.jobs.enqueue(distillExportJob(day));
    await deps.prisma.distillState.upsert({
      where: { id: "singleton" },
      create: { id: "singleton", nextRunAt: nextRunAfter(now, exportHour()), lastEnqueuedAt: now },
      update: { nextRunAt: nextRunAfter(now, exportHour()), lastEnqueuedAt: now },
    });
  };
}
