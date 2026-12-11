import { binCutoff, BIN_PURGE_BATCH, purgeKeys, type PurgePlanItem } from "./bin-policy";
import type { StudioDb } from "./db";

export interface PurgeStore { bucket: string; deleteObject(key: string): Promise<void> }
export interface PurgeResult { purged: number; failed: number; objectsDeleted: number }

type PurgeDependencies = { db: Pick<StudioDb, "call">; store: PurgeStore };

export async function finishStudioBinPurge(item: PurgePlanItem, { db, store }: PurgeDependencies, onDelete?: () => void): Promise<boolean> {
  for (const key of purgeKeys(item, store.bucket)) {
    await store.deleteObject(key);
    onDelete?.();
  }
  return db.call<boolean>("studio_bin_finish_claimed_purge", { p_kind: item.kind, p_location_id: item.locationId, p_id: item.id });
}

/** Claim ahead of external deletion so a partially purged item cannot be restored. */
export async function runStudioBinPurge(deps: PurgeDependencies & { now?: Date; log?: (message: string) => void }): Promise<PurgeResult> {
  const cutoff = binCutoff(deps.now ?? new Date()).toISOString();
  const plan = await deps.db.call<Pick<PurgePlanItem, "kind" | "locationId" | "id">[]>("studio_bin_purge_candidates", { p_cutoff: cutoff, p_limit: BIN_PURGE_BATCH });
  const result: PurgeResult = { purged: 0, failed: 0, objectsDeleted: 0 };
  for (const candidate of plan) {
    try {
      const item = await deps.db.call<PurgePlanItem | null>("studio_bin_claim_purge", {
        p_kind: candidate.kind, p_location_id: candidate.locationId, p_id: candidate.id, p_cutoff: cutoff,
      });
      if (item && await finishStudioBinPurge(item, deps, () => { result.objectsDeleted += 1; })) result.purged += 1;
    } catch (error) {
      result.failed += 1;
      deps.log?.(`bin purge failed for ${candidate.kind} ${candidate.id}: ${error instanceof Error ? error.message : "unknown"}`);
    }
  }
  return result;
}
