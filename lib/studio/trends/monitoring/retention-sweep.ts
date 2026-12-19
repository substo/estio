/**
 * Studio Trends phase 3: the retention sweep, called on every cron tick.
 *
 * It runs whatever the monitor status and whether Trends is on for a Location: data past its delete-by date is removed even when
 * monitoring is paused, revoked or off. `studio_trends_purge_expired` does the deleting in bounded steps (`p_limit` rows per step);
 * this loop repeats it while a step still found a full batch, within a batch count and a deadline.
 */
import type { StudioDb } from "../../db";

export interface PurgeCounts {
  planMissed: number; observationsDeleted: number; displayCleared: number; contendersDeleted: number;
  notificationsDeleted: number; usageDeleted: number; runsDeleted: number; metadataDeleted: number;
}

export interface RetentionSweepResult extends PurgeCounts {
  batches: number;
  /** True when the sweep stopped at its limits with more work likely left (the next tick continues). */
  more: boolean;
}

export interface RetentionSweepOptions {
  now?: Date;
  /** Rows per step and per kind of data. SQL accepts 1 to 5000. */
  batchSize?: number;
  /** Most steps per tick. */
  maxBatches?: number;
  /** `Date.now()` value after which no new step starts. */
  deadline?: number;
}

const KEYS: ReadonlyArray<keyof PurgeCounts> = ["planMissed", "observationsDeleted", "displayCleared", "contendersDeleted", "notificationsDeleted", "usageDeleted", "runsDeleted", "metadataDeleted"];

export async function runRetentionSweep(db: Pick<StudioDb, "call">, options: RetentionSweepOptions = {}): Promise<RetentionSweepResult> {
  const batchSize = Math.min(5000, Math.max(1, Math.floor(options.batchSize ?? 1000)));
  const maxBatches = Math.max(1, Math.floor(options.maxBatches ?? 5));
  const total: RetentionSweepResult = { planMissed: 0, observationsDeleted: 0, displayCleared: 0, contendersDeleted: 0, notificationsDeleted: 0, usageDeleted: 0, runsDeleted: 0, metadataDeleted: 0, batches: 0, more: false };
  for (let i = 0; i < maxBatches; i += 1) {
    if (options.deadline !== undefined && Date.now() >= options.deadline) { total.more = true; break; }
    const step = await db.call<Partial<PurgeCounts>>("studio_trends_purge_expired", { p_now: (options.now ?? new Date()).toISOString(), p_limit: batchSize });
    total.batches += 1;
    let full = false;
    for (const key of KEYS) {
      const n = Number(step?.[key] ?? 0);
      if (Number.isFinite(n) && n > 0) { total[key] += n; if (n >= batchSize) full = true; }
    }
    if (!full) return total;
    if (i === maxBatches - 1) total.more = true;
  }
  return total;
}
