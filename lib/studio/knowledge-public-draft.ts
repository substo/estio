import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { canManageStudioAi } from "./ai-settings-policy";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { isKnowledgeId } from "./knowledge-policy";
import { buildPublicPageDraft, type PublicPageTakeaway } from "./knowledge-public-draft-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";

export interface KnowledgePublicDraft {
  content: string;
  version: number;
}

export async function getKnowledgePublicDraft(locationId: string, subjectId: string): Promise<KnowledgePublicDraft | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !canManageStudioAi(access) || !isKnowledgeId(subjectId)) return null;
  return studioDb.one(Prisma.sql`SELECT content,version FROM studio.studio_knowledge_public_drafts
    WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid`);
}

export async function saveKnowledgePublicDraft(locationId: string, subjectId: string, input: { version: number; content: string } | null) {
  const access = await requireOwnStudioCommandLocation(locationId);
  if (!canManageStudioAi(access)) throw new StudioCommandError("A Location owner or admin is required.", 403);
  if (!isKnowledgeId(subjectId) || input && (!Number.isSafeInteger(input.version) || input.version < 1 ||
    !input.content.trim() || input.content.length > 16_000 || input.content.includes("\0"))) {
    throw new StudioCommandError("Check the draft and try again.");
  }
  let draft;
  if (!input) {
    const existing = await getKnowledgePublicDraft(locationId, subjectId);
    if (existing) return existing;
    const subject = await studioDb.one<{ name: string }>(Prisma.sql`
      SELECT payload->>'name' AS name FROM studio.studio_knowledge_topics
      WHERE location_id=${locationId} AND id=${subjectId}::uuid AND id=subject_id`);
    if (!subject) throw new StudioCommandError("This subject is unavailable.", 404);
    const approved = await studioDb.rows<PublicPageTakeaway>(Prisma.sql`
      WITH RECURSIVE topics AS (
        SELECT id,''::text AS name FROM studio.studio_knowledge_topics
        WHERE location_id=${locationId} AND id=${subjectId}::uuid AND id=subject_id
        UNION ALL
        SELECT t.id,CASE WHEN p.name='' THEN t.payload->>'name' ELSE p.name END
        FROM studio.studio_knowledge_topics t JOIN topics p ON t.parent_id=p.id
        WHERE t.location_id=${locationId} AND t.subject_id=${subjectId}::uuid
      ), eligible AS (
        SELECT i.id,i.lens,i.statement,t.name AS topic,
          row_number() OVER (PARTITION BY i.lens ORDER BY i.valid_from DESC NULLS LAST,i.id) AS rank
        FROM studio.studio_knowledge_insights i JOIN topics t ON t.id=i.topic_id
        WHERE i.location_id=${locationId} AND i.subject_id=${subjectId}::uuid AND i.status='approved'
          AND i.superseded_by IS NULL AND i.lens IN ('problem','how_to','feature','positioning','offer','result','audience','pricing')
          AND t.name NOT IN ('Decisions','Progress and changes','Open items')
      )
      SELECT i.id,i.lens,i.statement,i.topic,
        (SELECT e.payload->>'quote' FROM studio.studio_knowledge_evidence e
         WHERE e.location_id=${locationId} AND e.insight_id=i.id AND e.payload->>'conversation_role'='user'
           AND i.topic='Owner voice' ORDER BY e.payload->>'observed_at' DESC NULLS LAST,e.id LIMIT 1) AS "ownerQuote"
      FROM eligible i WHERE i.rank<=8 ORDER BY i.rank,i.id`);
    draft = buildPublicPageDraft(subject.name, approved);
    if (!draft.takeawayIds.length) throw new StudioCommandError("Approve takeaways about this feature before drafting its public page.", 409);
  }
  try {
    return await studioDb.call<KnowledgePublicDraft>("studio_save_knowledge_public_draft", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId,
      p_version: input?.version ?? 0, p_content: input?.content.trim() ?? draft!.content,
      p_takeaways: draft?.takeawayIds ?? [],
    });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "40001") throw new StudioCommandError("The draft or its takeaways changed. Refresh the subject and try again.", 409);
    if (error instanceof StudioDbError && error.code === "42501") throw new StudioCommandError("A Location owner or admin is required.", 403);
    throw error;
  }
}
