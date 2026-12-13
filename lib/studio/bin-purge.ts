import { createHash } from "node:crypto";
import { binCutoff, BIN_PURGE_BATCH, purgeKeys, type PurgePlanItem } from "./bin-policy";
import type { StudioDb } from "./db";

export interface PurgeStore { bucket: string; deleteObject(key: string): Promise<void> }
export interface PurgeResult { purged: number; failed: number; objectsDeleted: number }

type PurgeDependencies = { db: Pick<StudioDb, "call">; store: PurgeStore };

export async function finishStudioBinPurge(item: PurgePlanItem, { db, store }: PurgeDependencies, onDelete?: () => void): Promise<boolean> {
  const isLibrary = item.kind === "library";
  if (isLibrary && item.objects.some(object => !object?.key?.startsWith(`${item.locationId}/`) ||
    (object.bucket && object.bucket !== store.bucket))) {
    throw new Error("Library purge has an object outside the configured store.");
  }
  const removed = new Set(item.removedObjectDigests);
  for (const key of purgeKeys(item, store.bucket)) {
    const digest = isLibrary ? createHash("sha256").update(key).digest("hex") : null;
    if (digest && removed.has(digest)) continue;
    await store.deleteObject(key);
    if (digest && !await db.call<boolean>("studio_ack_library_bin_object", {
      p_location: item.locationId, p_id: item.id, p_digest: digest,
    })) return false;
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
      if (candidate.kind === "knowledge_source") {
        const expired = await deps.db.call<boolean>("studio_expire_knowledge_source", {
          p_location: candidate.locationId, p_id: candidate.id, p_cutoff: cutoff,
        });
        if (expired) result.purged += 1;
        continue;
      }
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
