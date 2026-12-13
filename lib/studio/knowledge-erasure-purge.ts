import { Prisma } from "@prisma/client";
import { reconcileKnowledgeErasure, withErasureTransaction, type ErasureTransactions } from "./knowledge-erasure-db";
import type { ErasureJournal } from "./knowledge-erasure-journal";
import type { StudioR2Store } from "./media-r2";

type ErasureStore = Pick<StudioR2Store, "bucket" | "listPage" | "checkBucket" | "headObject" | "deleteObject">;
type Scope = { locationId: string; requestId: string };
type ObjectClaim = Scope & { digest: string; key: string };
const PAGE_SIZE = 100;
const SCANS_PER_RUN = 4;
const CLAIMS_PER_RUN = 10;

/** Run from the authenticated Studio Bin cron. One small page per request per run. */
export async function runStudioErasurePurge(prisma: ErasureTransactions, journal: ErasureJournal, store: ErasureStore) {
  await reconcileKnowledgeErasure(prisma, journal);
  await store.checkBucket();
  const result = { scanned: 0, acknowledged: 0, failed: 0 };
  const scans = await withErasureTransaction(prisma, db => db.rows<Scope>(Prisma.sql`
    SELECT q.location_id as "locationId", q.id as "requestId"
    FROM studio.studio_knowledge_erasure_requests q
    LEFT JOIN studio.studio_knowledge_erasure_scan s
      ON (s.location_id,s.request_id,s.bucket)=(q.location_id,q.id,${store.bucket})
    WHERE q.ledger_position IS NOT NULL AND q.database_applied_at < clock_timestamp()-interval '24 hours'
      AND (s.next_scan_at IS NULL OR s.next_scan_at <= clock_timestamp())
      AND EXISTS (SELECT FROM studio.studio_knowledge_erasure_receipts r
        WHERE (r.location_id,r.request_id,r.store)=(q.location_id,q.id,'object') AND r.confirmed_at IS NULL)
    ORDER BY s.next_scan_at NULLS FIRST,q.database_applied_at,q.location_id,q.id LIMIT ${SCANS_PER_RUN}`));

  for (const { locationId, requestId } of scans) {
    try {
      const scanned = await withErasureTransaction(prisma, async db => {
        const scope = { p_location: locationId, p_request: requestId, p_bucket: store.bucket };
        const scan = await db.call<{ cursor: string | null } | null>("studio_begin_erasure_object_scan", scope);
        if (!scan) return false;
        const eligible = /^[A-Za-z0-9_-]+$/.test(locationId) && locationId !== "__estio_knowledge_erasure";
        const page = eligible ? await store.listPage(locationId + "/", scan.cursor, PAGE_SIZE) : { keys: [], next: null };
        if (page.keys.length > PAGE_SIZE || page.keys.some(key => !key.startsWith(locationId + "/")) ||
          (page.next && (!page.keys.length || page.next === scan.cursor))) {
          throw new Error("Incomplete Knowledge erasure object inventory");
        }
        await db.rows(Prisma.sql`
          SELECT studio.studio_stage_erasure_object(${locationId},${requestId}::uuid,${store.bucket},k.key)
          FROM jsonb_array_elements_text(${JSON.stringify(page.keys)}::jsonb) k(key)`);
        if (!page.next) {
          await db.call("studio_finish_erasure_object_scan", {
            p_location: locationId, p_request: requestId, p_eligible: eligible,
          });
        }
        await db.call("studio_advance_erasure_object_scan", { ...scope, p_next: page.next });
        return true;
      });
      if (scanned) result.scanned++;
    } catch {
      result.failed++;
    }
  }

  for (let attempt = 0; attempt < CLAIMS_PER_RUN; attempt++) {
    try {
      const outcome = await withErasureTransaction(prisma, async db => {
        const claim = await db.one<ObjectClaim>(Prisma.sql`
          SELECT location_id as "locationId",request_id as "requestId",digest,object_key as key
          FROM studio.studio_knowledge_erasure_object_claims
          WHERE bucket=${store.bucket} AND object_key IS NOT NULL AND next_attempt_at <= clock_timestamp()
          ORDER BY next_attempt_at,digest LIMIT 1 FOR UPDATE SKIP LOCKED`);
        if (!claim) return "empty";
        const args = { p_location: claim.locationId, p_request: claim.requestId, p_bucket: store.bucket,
          p_key: claim.key, p_digest: claim.digest };
        let reason = "shared_or_concurrent_reference";
        if (await db.call<boolean>("studio_check_erasure_object", args)) {
          try {
            // Retried DELETE is safe. Confirm absence in the configured bucket even
            // when the first DELETE succeeded but the process lost its receipt.
            await store.deleteObject(claim.key, AbortSignal.timeout(6_000));
            if (await store.headObject(claim.key, AbortSignal.timeout(6_000)) === null &&
                await db.call<boolean>("studio_ack_erasure_object", args)) return "acknowledged";
            reason = "object_absence_unverified";
          } catch {
            // R2 errors may include a URL or object key. Persist a fixed code only.
            reason = "object_store_retry";
          }
        }
        await db.call("studio_retry_erasure_object", { p_location: claim.locationId, p_request: claim.requestId,
          p_digest: claim.digest, p_reason: reason });
        return "failed";
      });
      if (outcome === "empty") break;
      if (outcome === "acknowledged") result.acknowledged++;
      if (outcome === "failed") result.failed++;
    } catch {
      result.failed++;
      break;
    }
  }
  return result;
}
