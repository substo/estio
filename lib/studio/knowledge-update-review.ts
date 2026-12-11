import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import type { ReviewEntry } from "./knowledge-update-review-policy";
import { studioDb } from "./studio-db";

/** Updates that cite the source by ID, whether it is a Library record, an excerpt or a subject source. */
const sourceCondition = (source: string) => Prisma.sql`EXISTS (
  SELECT 1 FROM jsonb_array_elements(u.evidence_refs) r
  LEFT JOIN studio.studio_knowledge_evidence e ON e.location_id=u.location_id AND e.id::text=r->>'evidenceId'
  LEFT JOIN studio.studio_knowledge_excerpts x ON x.location_id=u.location_id AND x.id::text=coalesce(r->>'sourceId',e.source_id::text)
  WHERE coalesce(r->>'sourceId',e.source_id::text)=${source} OR x.source_id::text=${source})`;

/** Lightweight navigation for the Location. The page loads the diff for the selected update only. */
export async function listReviewEntries(locationId: string, sourceId?: string, applied = false): Promise<ReviewEntry[]> {
  if (!await getStudioAccess(locationId)) return [];
  return studioDb.rows<ReviewEntry>(Prisma.sql`
    SELECT u.id,u.subject_id AS "subjectId",u.target_insight_id AS "targetInsightId",u.action
    FROM studio.studio_knowledge_updates u
    JOIN studio.studio_knowledge_topics s ON s.location_id=u.location_id AND s.id=u.subject_id
    WHERE u.location_id=${locationId} AND s.parent_id IS NULL
      AND ${applied ? Prisma.sql`u.status IN ('applied','auto_applied')` : Prisma.sql`u.status='proposed'`}
      ${sourceId ? Prisma.sql`AND (EXISTS (
        SELECT 1 FROM studio.studio_knowledge_imports i
        WHERE i.location_id=u.location_id AND i.record_id=${sourceId}::uuid
          AND u.produced_by_job_id IN (i.body_job_id,i.slides_job_id)
      ) OR ${sourceCondition(sourceId)})` : Prisma.empty}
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
