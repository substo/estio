import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { legacyReviewUnshadowed } from "./knowledge-v2-review-filter";
import type { ReviewEntry } from "./knowledge-update-review-policy";
import { studioDb } from "./studio-db";

/** Legacy proposals in the Location. The page loads the diff for the selected update only. */
export async function listReviewEntries(locationId: string): Promise<ReviewEntry[]> {
  if (!await getStudioAccess(locationId)) return [];
  return studioDb.rows<ReviewEntry>(Prisma.sql`
    SELECT u.id,u.subject_id AS "subjectId",u.target_insight_id AS "targetInsightId",u.action
    FROM studio.studio_knowledge_updates u
    JOIN studio.studio_knowledge_topics s ON s.location_id=u.location_id AND s.id=u.subject_id
    WHERE u.location_id=${locationId} AND s.parent_id IS NULL AND u.status='proposed'
      AND ${legacyReviewUnshadowed(Prisma.sql`u.location_id`, Prisma.sql`u.subject_id`, Prisma.sql`u.id`)}
    ORDER BY lower(s.payload->>'name'),s.id,u.created_at,u.id`);
}

/** A batch groups the cascades of one bulk Keep so each overview is checked once. Sealing releases them. */
export async function openCascadeBatch(locationId: string): Promise<string> {
  const access = await requireOwnStudioCommandLocation(locationId);
  return studioDb.call<string>("studio_open_knowledge_cascade_batch", { p_location: locationId, p_app: access.app, p_user: access.userId });
}

export async function sealCascadeBatch(locationId: string, batchId: string): Promise<{ chains: number; advanced: number }> {
  const access = await requireOwnStudioCommandLocation(locationId);
  const sealed = await studioDb.call<{ chains: string[] }>("studio_seal_knowledge_cascade_batch", {
    p_location: locationId, p_app: access.app, p_user: access.userId, p_batch: batchId,
  });
  let advanced = 0;
  // One call per chain, so no call holds more than its own chain and the batch for a moment. A step that cannot run yet
  // (no ready Mac) stays waiting and the schedule sweep retries it.
  for (const chain of sealed.chains) {
    try {
      await studioDb.call<string>("studio_advance_knowledge_cascade", { p_location: locationId, p_chain: chain, p_route: null, p_retry: false });
      advanced += 1;
    } catch { /* The sweep advances it. */ }
  }
  return { chains: sealed.chains.length, advanced };
}
