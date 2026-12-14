import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { isKnowledgeId } from "./knowledge-policy";
import type { SplitStatementPage, TopicStructureChange, TopicStructureDecision, TopicStructureProposal } from "./knowledge-screen-commands";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";

export type TopicStructurePreview = {
  token: string;
  blocked: boolean;
  topicName: string;
  destinationName: string | null;
  statementCount: number;
  descendantCount: number;
};

export type TopicStructureHistory = {
  id: string;
  topicId: string;
  operation: TopicStructureChange["operation"] | "undo";
  topicName: string;
  destinationName: string | null;
  reason: string | null;
  attribution: string;
  createdAt: string;
  statementCount: number;
  namePinned: boolean;
  positionPinned: boolean;
  undone: boolean;
  restoredOperation: TopicStructureChange["operation"] | null;
  maintenanceMode?: "automatic" | "approved" | null;
};

function reportStructureError(error: unknown): never {
  if (error instanceof StudioDbError) {
    switch (error.code) {
      case "42501": throw new StudioCommandError("A Location owner or admin is required.", 403);
      case "P0002": throw new StudioCommandError("This topic or change is unavailable in this subject.", 404);
      case "KST01": throw new StudioCommandError("A topic pin blocks this change.", 409);
      case "KST02": throw new StudioCommandError("This change would alter topic visibility.", 409);
      case "40001":
      case "40P01": throw new StudioCommandError("The topics or Statements changed. Reload and review them again.", 409);
      case "23505": throw new StudioCommandError("A topic already uses this name here, or this request was already used.", 409);
      case "22023":
      case "23514": throw new StudioCommandError("Check the topic name, destination, depth, and selected Statements.");
    }
  }
  throw error;
}

export async function previewTopicStructure(locationId: string, proposal: TopicStructureProposal): Promise<TopicStructurePreview> {
  const access = await requireOwnStudioCommandLocation(locationId);
  return studioDb.call<TopicStructurePreview>("studio_preview_knowledge_structure", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId,
    p_subject: proposal.subjectId, p_change: proposal.change,
  }).catch(reportStructureError);
}

export async function decideTopicStructure(locationId: string, decision: TopicStructureDecision): Promise<{ topicId: string }> {
  const access = await requireOwnStudioCommandLocation(locationId);
  const apply = decision.action === "apply";
  return studioDb.call<{ topicId: string }>("studio_apply_knowledge_structure", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId, p_request: decision.requestId,
    p_subject: apply ? decision.proposal.subjectId : decision.subjectId,
    p_change: apply ? decision.proposal.change : { operation: "undo", historyId: decision.historyId },
    p_token: apply ? decision.token : null,
  }).catch(reportStructureError);
}

/** Resolve inside an already authorized subject. The caller keeps the original address. */
export async function resolveSubjectTopic(locationId: string, subjectId: string, topicId: string): Promise<string | null> {
  if (![subjectId, topicId].every(isKnowledgeId) || !await getStudioAccess(locationId)) return null;
  const row = await studioDb.one<{ id: string | null }>(Prisma.sql`
    SELECT studio.studio_knowledge_current_topic(${locationId},${subjectId}::uuid,${topicId}::uuid) AS id`);
  return row?.id ?? null;
}

export async function listSplitStatements(locationId: string, scope: SplitStatementPage) {
  const access = await requireOwnStudioCommandLocation(locationId);
  if (access.role !== "ADMIN") throw new StudioCommandError("A Location owner or admin is required.", 403);
  const rows = await studioDb.rows<{ id: string; label: string }>(Prisma.sql`
    SELECT h.id,left(coalesce(nullif(h.levels->>'headline',''),h.statement),240) AS label
    FROM studio.studio_knowledge_statement_heads h
    JOIN studio.studio_knowledge_topics t ON (t.location_id,t.subject_id,t.id)=(h.location_id,h.subject_id,h.topic_id)
    WHERE (h.location_id,h.subject_id,h.topic_id)=(${access.locationId},${scope.subjectId}::uuid,${scope.topicId}::uuid)
      AND h.status='approved' AND h.superseded_by IS NULL AND t.merged_into IS NULL
      AND studio.studio_knowledge_code_current(h.location_id,h.id)
      ${scope.after ? Prisma.sql`AND h.id>${scope.after}::uuid` : Prisma.empty}
    ORDER BY h.id LIMIT 31`);
  const items = rows.slice(0, 30);
  return { items, next: rows.length > items.length ? items.at(-1)?.id : undefined };
}

export async function listTopicStructureHistory(locationId: string, subjectId: string, page: number) {
  const access = await getStudioAccess(locationId);
  if (access?.role !== "ADMIN" || !isKnowledgeId(subjectId)) return { items: [], hasNext: false };
  const rows = await studioDb.rows<TopicStructureHistory>(Prisma.sql`
    SELECT h.id,h.topic_id AS "topicId",h.operation,h.proposal->>'reason' AS reason,
      (CASE WHEN h.operation='undo' THEN h.after_state ELSE h.before_state END)#>>ARRAY['nodes',h.topic_id::text,'name'] AS "topicName",
      CASE h.operation WHEN 'rename' THEN h.proposal->>'name' WHEN 'split' THEN h.proposal->>'name'
      WHEN 'merge' THEN h.before_state#>>ARRAY['nodes',h.proposal->>'destinationId','name']
      WHEN 'move' THEN h.before_state#>>ARRAY['nodes',h.proposal->>'destinationId','name'] END AS "destinationName",
      h.created_at AS "createdAt",
      CASE WHEN (h.actor_app,h.actor)=(${access.app},${access.userId}) THEN 'You'
        ELSE coalesce(nullif(btrim(concat_ws(' ',to_jsonb(u)->>'firstName',to_jsonb(u)->>'lastName')),''),to_jsonb(u)->>'name','Location account') END AS attribution,
      (SELECT count(*)::int FROM jsonb_object_keys(h.after_state->'statements')) AS "statementCount",
      (h.after_state#>>ARRAY['nodes',h.topic_id::text,'namePinned'])::boolean AS "namePinned",
      (h.after_state#>>ARRAY['nodes',h.topic_id::text,'positionPinned'])::boolean AS "positionPinned",
      EXISTS (SELECT FROM studio.studio_knowledge_structure_history undo WHERE undo.location_id=h.location_id AND undo.reverts=h.id) AS undone,
      restored.operation AS "restoredOperation",
      CASE WHEN maintenance.job_id IS NOT NULL THEN
        CASE WHEN command.request->>'action'='maintenance.approved' THEN 'approved' ELSE 'automatic' END
      END AS "maintenanceMode"
    FROM studio.studio_knowledge_structure_history h
    LEFT JOIN public."User" u ON u."clerkId"=h.actor AND u."authRealm"::text=h.actor_app
    LEFT JOIN studio.studio_knowledge_structure_history restored ON restored.location_id=h.location_id AND restored.id=h.reverts
    LEFT JOIN studio.studio_knowledge_maintenance_runs maintenance
      ON (maintenance.location_id,maintenance.subject_id,maintenance.history_id)=(h.location_id,h.subject_id,h.id)
    LEFT JOIN studio.studio_knowledge_commands command ON (command.location_id,command.request_id)=(h.location_id,h.id)
    WHERE (h.location_id,h.subject_id)=(${access.locationId},${subjectId}::uuid)
    ORDER BY h.created_at DESC,h.id DESC LIMIT 31 OFFSET ${page * 30}`);
  return { items: rows.slice(0, 30), hasNext: rows.length > 30 };
}
