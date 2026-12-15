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
  const isSubject = item.kind === "knowledge_subject";
  const framePath = /^[A-Za-z0-9_-]+\/legacy-knowledge\/evidence\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{64}$/;
  const legacyPrefix = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (isSubject && (item.jobs.length || item.objects.some(object => object?.bucket !== store.bucket ||
    (object.legacyPrefix !== undefined && !legacyPrefix.test(object.legacyPrefix)) ||
    !object.key?.startsWith(`${object.legacyPrefix ?? item.locationId}/`) || !framePath.test(object.key)))) {
    throw new Error("Subject purge has an unverified storage address.");
  }
  const removed = new Set(item.removedObjectDigests);
  const keys = isSubject ? new Set(item.objects.map(object => object.key)) : purgeKeys(item, store.bucket);
  for (const key of keys) {
    const digest = isLibrary ? createHash("sha256").update(key).digest("hex") : null;
    if (digest && removed.has(digest)) continue;
    await store.deleteObject(key);
    if (digest && !await db.call<boolean>("studio_ack_library_bin_object", {
      p_location: item.locationId, p_id: item.id, p_digest: digest,
    })) return false;
    if (isSubject && !await db.call<boolean>("studio_ack_subject_bin_object", {
      p_location: item.locationId, p_subject: item.id, p_bucket: store.bucket, p_key: key,
    })) return false;
    onDelete?.();
  }
  if (isSubject) return db.call<boolean>("studio_subject_bin_finish", { p_location: item.locationId, p_subject: item.id });
  return db.call<boolean>("studio_bin_finish_claimed_purge", { p_kind: item.kind, p_location_id: item.locationId, p_id: item.id });
}

/** Claim ahead of external deletion so a partially purged item cannot be restored. */
export async function runStudioBinPurge(deps: Omit<PurgeDependencies, "store"> & { store: PurgeStore | null; now?: Date; log?: (message: string) => void }): Promise<PurgeResult> {
  const cutoff = binCutoff(deps.now ?? new Date()).toISOString();
  const { db, store } = deps;
  const fn = store ? "studio_bin_purge_candidates" : "studio_bin_paste_purge_candidates";
  const plan = await db.call<Pick<PurgePlanItem, "kind" | "locationId" | "id">[]>(fn, { p_cutoff: cutoff, p_limit: BIN_PURGE_BATCH });
  const result: PurgeResult = { purged: 0, failed: 0, objectsDeleted: 0 };
  try {
    result.purged += await db.call<number>("studio_expire_knowledge_subject_bin", { p_cutoff: cutoff, p_limit: BIN_PURGE_BATCH });
  } catch {
    result.failed += 1;
    deps.log?.("Knowledge subject expiry could not run.");
  }
  try {
    const subjects = await db.call<typeof plan>("studio_subject_bin_purge_candidates", { p_cutoff: cutoff, p_limit: BIN_PURGE_BATCH });
    if (store) plan.push(...subjects);
    else if (subjects.length) {
      result.failed += subjects.length;
      deps.log?.("Subject attachment purge is waiting for media storage.");
    }
  } catch {
    result.failed += 1;
    deps.log?.("Subject attachment purge could not list candidates.");
  }
  for (const candidate of plan) {
    try {
      if (candidate.kind === "knowledge_source" || candidate.kind === "knowledge_paste") {
        const fn = candidate.kind === "knowledge_paste" ? "studio_expire_knowledge_paste" : "studio_expire_knowledge_source";
        const expired = await db.call<boolean>(fn, {
          p_location: candidate.locationId, p_id: candidate.id, p_cutoff: cutoff,
        });
        if (expired) result.purged += 1;
        continue;
      }
      if (!store) continue;
      const item = candidate.kind === "knowledge_subject"
        ? await db.call<PurgePlanItem | null>("studio_claim_expired_subject_bin", {
          p_location: candidate.locationId, p_subject: candidate.id, p_cutoff: cutoff, p_bucket: store.bucket,
        })
        : await db.call<PurgePlanItem | null>("studio_bin_claim_purge", {
          p_kind: candidate.kind, p_location_id: candidate.locationId, p_id: candidate.id, p_cutoff: cutoff,
        });
      if (!item) continue;
      if (!await finishStudioBinPurge(item, { db, store }, () => { result.objectsDeleted += 1; })) {
        throw new Error("The purge did not finalize.");
      }
      result.purged += 1;
    } catch (error) {
      result.failed += 1;
      deps.log?.(`bin purge failed for ${candidate.kind} ${candidate.id}: ${error instanceof Error ? error.message : "unknown"}`);
    }
  }
  return result;
}
