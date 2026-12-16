import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { isKnowledgeId } from "./knowledge-policy";
import { knowledgeReader, liveLibrarySource, sharedStatement } from "./knowledge-reader-sql";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";
import { legacyReviewUnshadowed, v2ReviewVisible } from "./knowledge-v2-review-filter";
import { isKnowledgeLens, type KnowledgeAuthority, type KnowledgeLens, type KnowledgeUpdateAction } from "./knowledge-base-policy";

export interface KnowledgeSubjectSettings {
  outlineAutoApply?: boolean;
  template: string;
  lenses: KnowledgeLens[];
  is_our_business: boolean;
  goal?: string;
}

export interface KnowledgeSubject {
  id: string;
  name: string;
  subject: KnowledgeSubjectSettings;
}

export interface KnowledgeSubjectSummary extends KnowledgeSubject {
  headline: string | null;
  stale: boolean | null;
  pending_updates: number;
  lensCounts: KnowledgeSubjectDetail["lensCounts"];
  /** Topics under the subject, and its named sources, for the home card line "N topics · N sources". */
  topicCount: number;
  sourceCount: number;
}

export interface KnowledgeTopicNode {
  id: string;
  parent_id: string | null;
  depth: number;
  name: string;
  namePinned?: boolean;
  positionPinned?: boolean;
  kind?: "page" | "aspect";
  group?: string | null;
  pageLabel?: string;
  aspectLabel?: string;
  route?: string | null;
  children: KnowledgeTopicNode[];
}

export interface KnowledgeBrief {
  topic_id: string;
  headline: string;
  summary: string;
  brief: string;
  cited_insight_ids: string[];
  version: number;
  stale: boolean;
  stale_since: string | null;
  generated_by_job_id: string | null;
  model: string | null;
  updated_at: string;
}

export interface KnowledgeSubjectDetail extends KnowledgeSubject {
  discoveryEnabled: boolean;
  pendingUpdates: number;
  tree: KnowledgeTopicNode;
  lensCounts: Partial<Record<KnowledgeLens, number>>;
  briefs: KnowledgeBrief[];
}

export type KnowledgeEntityKind = "creator" | "company" | "product" | "offer" | "person";
export type KnowledgeEntityRole = "about" | "by" | "competitor_of";
export interface KnowledgeProposedEntity {
  kind: KnowledgeEntityKind;
  name: string;
  role: KnowledgeEntityRole;
  channelRecordId?: string;
}

export type KnowledgeEvidenceRef = { authority: KnowledgeAuthority; watchId?: string } & (
  | { evidenceId: string }
  | { sourceId: string; citation: { quote: string } & Record<string, unknown> }
);

export interface KnowledgeUpdateEdits {
  statement?: string;
  lens?: KnowledgeLens;
  topicPath?: string[];
  entities?: KnowledgeProposedEntity[];
  winner?: "target" | "proposed";
}

export type KnowledgeUpdateStatus = "proposed" | "applied" | "auto_applied" | "dismissed";
export type PilotChange = {
  input: { operation: "insert" | "revise" | "corroborate" | "merge" | "move" | "flag_conflict" | "create_topic" | "link"; relation?: "related_to" | "implements" | "contrasts_with" };
  before: { text: string; topicId: string; version: number } | null;
  after: string | null;
  retiring: Array<{ id: string; text: string }>;
  linked?: { id: string; text: string };
};

export interface KnowledgeUpdate {
  id: string;
  subject_id: string;
  topic_id: string | null;
  action: KnowledgeUpdateAction;
  target_insight_id: string | null;
  target_version: number | null;
  proposed_statement: string | null;
  proposed_kind: string | null;
  proposed_lens: KnowledgeLens | null;
  proposed_topic_path: string[];
  proposed_entities: KnowledgeProposedEntity[];
  evidence_refs: KnowledgeEvidenceRef[];
  reasoning: string;
  /** One plain line saying what the update is about. Null on updates made before summaries existed. */
  proposed_summary?: string | null;
  pilot_change?: PilotChange | null;
  unconfirmed?: boolean;
  authority: KnowledgeAuthority;
  status: KnowledgeUpdateStatus;
  decided_by: string | null;
  decided_at: string | null;
  produced_by_job_id: string | null;
  model: string | null;
  idempotency_key: string;
  created_at: string;
  undone_by: string | null;
  undone_at: string | null;
  decision: {
    edits: KnowledgeUpdateEdits;
    newInsightId: string | null;
    newVersion: number | null;
    targetInsightId: string | null;
    targetVersion: number | null;
    evidenceIds: string[];
    preferredInsightId: string | null;
  } | null;
}

export type KnowledgeWatchSource = "youtube_channel" | "web_page" | "web_section" | "rss" | "youtube_comments" | "repository_docs" | "agent_conversations" | "code_changes";
export interface KnowledgeWatch {
  id: string;
  subject_id: string;
  source_type: KnowledgeWatchSource;
  source_name?: string | null;
  source_platform?: string | null;
  target: { url?: string; channelId?: string; repoPath?: string; includeGlobs?: string[] } & Record<string, unknown>;
  authority: KnowledgeAuthority;
  cadence_hours: number;
  trust_auto_apply: boolean | null;
  enabled: boolean;
  last_checked_at: string | null;
  last_fingerprint: string | null;
  next_run_at: string;
  last_error: string | null;
  /** Backfill units collected so far. AI coding chats count turns and code sources count features and commits. */
  progress?: { read: number; total: number; estimated?: boolean; complete?: boolean; startedAt?: string; commitsRead?: number; totalCommits?: number } | null;
  verified?: { sha: string; date: string } | null;
  check_status?: "queued" | "running" | null;
  quick_test_pending?: boolean;
  detached?: boolean;
  proposal_count?: number;
}

export interface KnowledgeCandidate {
  id: string;
  topic_id: string;
  statement: string;
  lens: KnowledgeLens | null;
  kind: string | null;
  authority: KnowledgeAuthority | null;
  version: number;
  score: number;
}

export async function listSubjects(locationId: string): Promise<KnowledgeSubjectSummary[] | null> {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  return studioDb.rows(Prisma.sql`
    SELECT t.id,t.payload->>'name' AS name,t.payload->'subject' AS subject,b.headline,b.stale,
      ((SELECT count(*) FROM studio.studio_knowledge_updates u
       WHERE u.location_id=t.location_id AND u.subject_id=t.id AND u.status='proposed' AND reader."canReadPrivate")
       + (SELECT count(*) FROM studio.studio_knowledge_changes c
       WHERE c.location_id=t.location_id AND c.subject_id=t.id AND c.status='pending'
          AND studio.studio_knowledge_paste_version_active(c.location_id,c.paste_version_id)
          AND ${v2ReviewVisible(access)})) AS pending_updates,
      (SELECT coalesce(jsonb_object_agg(lens,total),'{}') FROM (
        SELECT h.lens,count(*) AS total FROM studio.studio_knowledge_statement_heads h
        WHERE h.location_id=t.location_id AND h.subject_id=t.id AND h.status='approved'
          AND h.superseded_by IS NULL AND h.lens IS NOT NULL
          AND (reader."canReadPrivate" OR (${sharedStatement})) GROUP BY h.lens
      ) counts) AS "lensCounts",
      (SELECT count(*)::int FROM studio.studio_knowledge_topics c WHERE c.location_id=t.location_id AND c.subject_id=t.id AND c.depth>0 AND c.merged_into IS NULL
        AND (reader."canReadPrivate" OR studio.studio_knowledge_topic_scope(c.location_id,c.subject_id,c.id)=0)) AS "topicCount",
      (SELECT count(*)::int FROM studio.studio_knowledge_subject_sources s
        LEFT JOIN studio.studio_records r ON (r.location_id,r.id)=(s.location_id,s.library_record_id)
        WHERE s.location_id=t.location_id AND s.subject_id=t.id AND s.detached_at IS NULL AND s.binned_at IS NULL AND s.retired_at IS NULL
          AND ${liveLibrarySource}
          AND (reader."canReadPrivate" OR s.visibility<>'restricted' AND coalesce(r.payload->>'visibility','') NOT IN ('private','restricted'))) AS "sourceCount"
    FROM studio.studio_knowledge_topics t
    CROSS JOIN (${knowledgeReader(access)}) reader
    LEFT JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id
    WHERE t.location_id=${access.locationId} AND t.subject_id=t.id
      AND (reader."canReadPrivate" OR studio.studio_knowledge_topic_scope(t.location_id,t.subject_id,t.id)=0)
    ORDER BY lower(t.payload->>'name'),t.id`);
}

export async function getSubject(locationId: string, subjectId: string): Promise<KnowledgeSubjectDetail | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(subjectId)) return null;
  const detail = await studioDb.one<KnowledgeSubject & Pick<KnowledgeSubjectDetail, "discoveryEnabled" | "pendingUpdates"> & {
    topics: Array<Omit<KnowledgeTopicNode, "children">>;
    lensCounts: KnowledgeSubjectDetail["lensCounts"];
    briefs: KnowledgeBrief[];
  }>(Prisma.sql`
    SELECT root.id,root.payload->>'name' AS name,root.payload->'subject' AS subject,root.discovery_enabled AS "discoveryEnabled",
      ((SELECT count(*) FROM studio.studio_knowledge_updates u WHERE u.location_id=root.location_id AND u.subject_id=root.id AND u.status='proposed')
        + (SELECT count(*) FROM studio.studio_knowledge_changes c WHERE c.location_id=root.location_id AND c.subject_id=root.id AND c.status='pending'
          AND studio.studio_knowledge_paste_version_active(c.location_id,c.paste_version_id)))::integer AS "pendingUpdates",
      detail.topics,detail."lensCounts",detail.briefs
    FROM studio.studio_knowledge_topics root
    CROSS JOIN LATERAL (
      WITH RECURSIVE subject_topics AS (
        SELECT id,parent_id,depth,payload,name_pinned,position_pinned,structure_version FROM studio.studio_knowledge_topics
        WHERE location_id=root.location_id AND subject_id=root.id AND merged_into IS NULL
      ), code_roots AS (
        SELECT DISTINCT u.proposed_topic_path->>0 AS name
        FROM studio.studio_knowledge_updates u
        CROSS JOIN LATERAL jsonb_array_elements(u.evidence_refs) ref
        JOIN studio.studio_knowledge_watches w ON w.location_id=u.location_id AND w.id::text=ref->>'watchId'
        WHERE u.location_id=root.location_id AND u.subject_id=root.id AND w.source_type='code_changes' AND NOT w.enabled
      ), legacy AS (
        SELECT id FROM subject_topics WHERE depth>0 AND (payload ? 'featureArea'
          OR (depth=1 AND payload->>'name' IN ('api','studio') AND payload->>'name' IN (SELECT name FROM code_roots)))
        UNION
        SELECT t.id FROM subject_topics t JOIN legacy l ON l.id=t.parent_id
      ), occupied AS (
        SELECT t.id,t.parent_id FROM subject_topics t WHERE t.structure_version>0 OR EXISTS (
          SELECT FROM studio.studio_knowledge_topics old
          WHERE (old.location_id,old.subject_id,old.merged_into)=(root.location_id,root.id,t.id)
        ) OR EXISTS (
          SELECT 1 FROM studio.studio_knowledge_statement_heads i WHERE i.location_id=root.location_id AND i.topic_id=t.id AND i.status='approved'
        ) OR EXISTS (
          SELECT 1 FROM studio.studio_knowledge_briefs b WHERE b.location_id=root.location_id AND b.topic_id=t.id AND NOT b.stale
        )
        UNION
        SELECT t.id,t.parent_id FROM subject_topics t JOIN occupied child ON child.parent_id=t.id
      ), topics AS (
        SELECT t.id,t.parent_id,t.depth,t.payload->>'name' AS name,t.name_pinned AS "namePinned",t.position_pinned AS "positionPinned",
          'aspect'::text AS kind,NULL::text AS "group",NULL::text AS route
        FROM subject_topics t
        WHERE t.id NOT IN (SELECT id FROM legacy) OR t.id IN (SELECT id FROM occupied)
      ), lens_counts AS (
        SELECT lens,count(*) AS total FROM studio.studio_knowledge_statement_heads
        WHERE location_id=root.location_id AND subject_id=root.id
          AND status='approved' AND superseded_by IS NULL AND lens IS NOT NULL GROUP BY lens
      )
      SELECT
        (SELECT jsonb_agg(to_jsonb(t) ORDER BY lower(t.name),t.id) FROM topics t) AS topics,
        coalesce((SELECT jsonb_object_agg(lens,total) FROM lens_counts),'{}') AS "lensCounts",
        coalesce((SELECT jsonb_agg(to_jsonb(b)-'location_id' ORDER BY b.topic_id)
          FROM studio.studio_knowledge_briefs b JOIN topics t ON t.id=b.topic_id
          WHERE b.location_id=root.location_id),'[]') AS briefs
    ) detail
    WHERE root.location_id=${access.locationId} AND root.id=${subjectId}::uuid AND root.subject_id=root.id`);
  if (!detail) return null;
  const { topics, ...subject } = detail;
  const nodes = new Map<string, KnowledgeTopicNode>(topics.map(topic => [topic.id, { ...topic, children: [] }]));
  for (const node of nodes.values()) {
    if (node.parent_id) nodes.get(node.parent_id)?.children.push(node);
  }
  return { ...subject, tree: nodes.get(subject.id)! };
}

export interface KnowledgeUpdateFilters {
  subjectId?: string;
  updateId?: string;
  status?: KnowledgeUpdateStatus;
  timeline?: boolean;
  legacyReview?: boolean;
  limit?: number;
  offset?: number;
}

export async function listUpdates(locationId: string, filters: KnowledgeUpdateFilters = {}): Promise<KnowledgeUpdate[] | null> {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const { subjectId, updateId, status, timeline, legacyReview, limit = 50, offset = 0 } = filters;
  if (subjectId !== undefined) requireId(subjectId);
  if (updateId !== undefined) requireId(updateId);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
    throw new StudioCommandError("Invalid Knowledge update page.");
  }
  return studioDb.rows(Prisma.sql`
    SELECT id,subject_id,topic_id,action,target_insight_id,target_version,proposed_statement,proposed_kind,proposed_lens,
      proposed_topic_path,proposed_entities,evidence_refs,reasoning,proposed_summary,unconfirmed,authority,status,decided_by,decided_at,produced_by_job_id,
      model,idempotency_key,created_at,undone_by,undone_at,decision,pilot_change
    FROM studio.studio_knowledge_updates u WHERE location_id=${access.locationId} AND status NOT IN ('staged','superseded')
      ${legacyReview ? Prisma.sql`AND ${legacyReviewUnshadowed(Prisma.sql`u.location_id`, Prisma.sql`u.subject_id`, Prisma.sql`u.id`)}` : Prisma.empty}
      ${subjectId ? Prisma.sql`AND subject_id=${subjectId}::uuid` : Prisma.empty}
      ${updateId ? Prisma.sql`AND id=${updateId}::uuid` : Prisma.empty}
      ${status ? Prisma.sql`AND status=${status}` : Prisma.empty}
      ${timeline ? Prisma.sql`AND status IN ('applied','auto_applied')` : Prisma.empty}
    ORDER BY ${timeline ? Prisma.sql`decided_at` : Prisma.sql`created_at`} DESC,id DESC LIMIT ${limit} OFFSET ${offset}`);
}

export async function listWatches(locationId: string, subjectId?: string): Promise<KnowledgeWatch[] | null> {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  if (subjectId !== undefined) requireId(subjectId);
  return studioDb.rows(Prisma.sql`
    SELECT id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply,enabled,
      last_checked_at,last_fingerprint,next_run_at,last_error
    FROM studio.studio_knowledge_watches WHERE location_id=${access.locationId}
      ${subjectId ? Prisma.sql`AND subject_id=${subjectId}::uuid` : Prisma.empty}
    ORDER BY subject_id,source_type,id`);
}

export async function findKnowledgeCandidates(
  locationId: string, subjectId: string, text: string, lens: KnowledgeLens | null = null, limit = 20,
): Promise<KnowledgeCandidate[]> {
  const access = await requireOwnStudioCommandLocation(locationId);
  return callKnowledge("studio_knowledge_candidates", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId,
    p_subject: requireId(subjectId), p_text: text, p_lens: lens, p_limit: limit,
  });
}

function requireId(value: string) {
  if (!isKnowledgeId(value)) throw new StudioCommandError("Invalid Knowledge ID.");
  return value;
}

async function callKnowledge<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await studioDb.call<T>(fn, args);
  } catch (error) {
    if (!(error instanceof StudioDbError)) throw error;
    if (error.code === "P0002") throw new StudioCommandError("This Knowledge item is unavailable.", 404);
    if (error.code === "42501") throw new StudioCommandError("This Knowledge action requires Location permission or owner review.", 403);
    if (error.code === "40001" || error.code === "40P01") throw new StudioCommandError("Knowledge changed. Reload and review the current state before retrying.", 409);
    if (error.code === "23505") throw new StudioCommandError("This request or name is already in use.", 409);
    if (error.code === "22023" || error.code === "22P02" || error.code === "23503" || error.code === "23514") {
      throw new StudioCommandError("Check the Knowledge fields and related items.");
    }
    throw error;
  }
}

async function command<T>(fn: string, locationId: string, requestId: string, args: Record<string, unknown>): Promise<T> {
  const access = await requireOwnStudioCommandLocation(locationId);
  return callKnowledge(fn, {
    p_location: access.locationId, p_app: access.app, p_user: access.userId, p_request: requireId(requestId), ...args,
  });
}

export interface KnowledgeTopicResult { topicId: string }
export interface KnowledgeUpdateResult {
  updateId: string;
  status: Exclude<KnowledgeUpdateStatus, "proposed">;
  undone: boolean;
  newInsightId: string | null;
  targetInsightId: string | null;
  preferredInsightId: string | null;
}

export function createSubject(locationId: string, requestId: string, input: { name: string; template: string; lenses: readonly KnowledgeLens[] }) {
  if (!input.lenses.every(isKnowledgeLens)) throw new StudioCommandError("Invalid Knowledge lens.");
  return command<KnowledgeTopicResult>("studio_create_knowledge_subject", locationId, requestId, {
    p_name: input.name, p_template: input.template, p_lenses: [...new Set(input.lenses)],
  });
}

export function renameSubject(locationId: string, requestId: string, subjectId: string, name: string) {
  return command<KnowledgeTopicResult>("studio_rename_knowledge_subject", locationId, requestId, { p_subject: requireId(subjectId), p_name: name });
}

export function setOurBusiness(locationId: string, requestId: string, subjectId: string | null) {
  return command<{ topicId: string | null }>("studio_set_knowledge_our_business", locationId, requestId,
    { p_subject: subjectId === null ? null : requireId(subjectId) });
}

export function createTopic(locationId: string, requestId: string, subjectId: string, parentId: string | null, name: string) {
  return command<KnowledgeTopicResult>("studio_create_knowledge_topic", locationId, requestId,
    { p_subject: requireId(subjectId), p_parent: parentId === null ? null : requireId(parentId), p_name: name });
}

export function applyKnowledgeUpdate(
  locationId: string, requestId: string, updateId: string, mode: "owner" | "auto", edits: KnowledgeUpdateEdits = {},
) {
  return command<KnowledgeUpdateResult>("studio_apply_knowledge_update", locationId, requestId,
    { p_update: requireId(updateId), p_mode: mode, p_edits: edits });
}

export function dismissKnowledgeUpdate(locationId: string, requestId: string, updateId: string) {
  return command<KnowledgeUpdateResult>("studio_dismiss_knowledge_update", locationId, requestId, { p_update: requireId(updateId) });
}

export function undoKnowledgeUpdate(locationId: string, requestId: string, updateId: string) {
  return command<KnowledgeUpdateResult>("studio_undo_knowledge_update", locationId, requestId, { p_update: requireId(updateId) });
}
