-- Cursor state for the daily transcript export (adapters/distill). System-only tables: the
-- worker reconciler and export job run as system; tenant sessions see no rows. No content is
-- stored here, only scheduling state and per-bot read cursors.

BEGIN;

CREATE TABLE "distill_state" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "nextRunAt" TIMESTAMPTZ,
    "lastEnqueuedAt" TIMESTAMPTZ,
    "lastExportAt" TIMESTAMPTZ,
    "lastExportDay" TEXT,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "distill_state_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "distill_cursors" (
    "botId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "afterCreatedAt" TIMESTAMPTZ,
    "afterId" TEXT,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "distill_cursors_pkey" PRIMARY KEY ("botId")
);

ALTER TABLE "distill_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "distill_cursors" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "distill_state_system" ON "distill_state"
  USING ((SELECT app_rls_bypass()));
CREATE POLICY "distill_cursors_system" ON "distill_cursors"
  USING ((SELECT app_rls_bypass()));

COMMIT;