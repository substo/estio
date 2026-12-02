import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { StudioCommandError } from "./command-error";
import { StudioDbError, type StudioDb } from "./db";
import { featureCard, featureCardMarkdown, toolSummaryTouchesPaths, type KnowledgeFeatureCard } from "./knowledge-feature-card-policy";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";

export type FeatureCardStatus = "not_built" | "building" | "ready_for_review" | "verified" | "stale";
export interface KnowledgeFeatureArea {
  id: string; key: string; name: string; watchId: string; repoPath: string; routes: Array<{ key: string; route: string; title: string; kind: "page" | "api" }>;
  featureCount: number; commit: string; committedAt: string; status: FeatureCardStatus; card: KnowledgeFeatureCard | null; proposal: KnowledgeFeatureCard | null;
  model: string | null; anchors: Array<{ path: string; blob: string }>;
}

export async function hasKnowledgeCodeSource(db: StudioDb, locationId: string, subjectId: string) {
  if (!isKnowledgeId(subjectId)) return false;
  return Boolean(await db.one<{ present: boolean }>(Prisma.sql`
    SELECT true AS present FROM studio.studio_knowledge_watches
    WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid AND source_type='code_changes' LIMIT 1`));
}

type AreaRow = Omit<KnowledgeFeatureArea, "routes" | "card" | "proposal" | "anchors" | "status"> & {
  routes: unknown; card: unknown; proposal: unknown; anchors: unknown; feature_status: string | null;
};

export async function listKnowledgeFeatureAreas(db: StudioDb, locationId: string, subjectId: string): Promise<KnowledgeFeatureArea[]> {
  if (!isKnowledgeId(subjectId)) return [];
  const rows = await db.rows<AreaRow>(Prisma.sql`
    SELECT t.id::text,t.payload#>>'{featureArea,key}' AS key,t.payload->>'name' AS name,w.id::text AS "watchId",w.target->>'repoPath' AS "repoPath",
      count(f.feature_key)::integer AS "featureCount",max(f.commit_sha) AS commit,max(f.committed_at)::text AS "committedAt",
      coalesce(jsonb_agg(jsonb_build_object('key',f.feature_key,'route',f.feature->>'route','title',f.feature->>'title','kind',f.feature->>'kind') ORDER BY f.feature->>'route') FILTER(WHERE f.feature_key IS NOT NULL),'[]') AS routes,
      b.feature_card AS card,b.feature_card_proposal AS proposal,b.feature_card_status AS feature_status,b.feature_card_model AS model,b.feature_card_anchors AS anchors
    FROM studio.studio_knowledge_topics t
    JOIN studio.studio_knowledge_watches w ON w.location_id=t.location_id AND w.subject_id=t.subject_id AND w.source_type='code_changes'
      AND w.id::text=t.payload#>>'{featureArea,watchId}'
    JOIN studio.studio_knowledge_code_features f ON f.location_id=t.location_id AND f.watch_id=w.id AND NOT f.removed
      AND f.feature#>>'{area,key}'=t.payload#>>'{featureArea,key}'
    LEFT JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id
    WHERE t.location_id=${locationId} AND t.subject_id=${subjectId}::uuid AND t.payload ? 'featureArea'
    GROUP BY t.id,t.payload,w.id,w.target,b.feature_card,b.feature_card_proposal,b.feature_card_status,b.feature_card_model,b.feature_card_anchors
    ORDER BY t.payload->>'name',t.id`);
  return rows.map(row => ({ ...row,
    routes: Array.isArray(row.routes) ? row.routes as KnowledgeFeatureArea["routes"] : [],
    card: featureCard.safeParse(row.card).data ?? null, proposal: featureCard.safeParse(row.proposal).data ?? null,
    anchors: Array.isArray(row.anchors) ? row.anchors as KnowledgeFeatureArea["anchors"] : [],
    status: row.feature_status === "building" || row.feature_status === "ready_for_review" || row.feature_status === "verified" || row.feature_status === "stale" ? row.feature_status : "not_built",
  }));
}

interface FeatureRow { feature_key: string; feature: Record<string, unknown>; commit_sha: string; committed_at: string }
interface ConversationRow { id: string; description: string; turns: unknown }

const header = /^\[(Claude Code|Codex|T3 Code) · [^·]+ · (\d{4}-\d\d-\d\dT[^ ]+) · (User|Assistant final|Tool summary)\]\n([\s\S]*?)(?=^\[(?:Claude Code|Codex|T3 Code) · |$)/gm;
type Exchange = { recordId: string; messages: Array<{ recordId: string; timestamp: string; role: "user" | "assistant"; text: string }> };
/** Whole exchanges only: an exchange is linked when its tool summary touches the area's files. The size bound falls between exchanges. */
function linkedConversationExchanges(rows: ConversationRow[], paths: Set<string>, maxBytes = 18_000) {
  const exchanges: Exchange[] = [];
  let bytes = 2;
  for (const row of rows) {
    let active: Exchange | null = null; let touched = false;
    const flush = () => {
      if (!active || !touched || !active.messages.some(message => message.role === "assistant")) return true;
      const size = Buffer.byteLength(JSON.stringify(active)) + 1;
      if (bytes + size > maxBytes) return false;
      exchanges.push(active); bytes += size; return true;
    };
    for (const match of row.description.matchAll(header)) {
      const kind = match[3];
      if (kind === "User") {
        if (!flush()) return exchanges;
        active = { recordId: row.id, messages: [{ recordId: row.id, timestamp: match[2], role: "user", text: match[4].trim() }] }; touched = false;
      } else if (kind === "Assistant final" && active) {
        active.messages.push({ recordId: row.id, timestamp: match[2], role: "assistant", text: match[4].trim() });
      } else if (kind === "Tool summary" && active) touched ||= toolSummaryTouchesPaths(match[4], paths);
    }
    if (!flush()) return exchanges;
  }
  return exchanges;
}

/** Build the bounded server-owned input. Conversation messages are whole; the boundary is between exchanges. */
export async function buildKnowledgeFeatureCardContext(db: StudioDb, locationId: string, areaId: string) {
  const topic = await db.one<{ key: string; subject_id: string; watch_id: string }>(Prisma.sql`
    SELECT t.payload#>>'{featureArea,key}' AS key,t.subject_id::text,w.id::text AS watch_id
    FROM studio.studio_knowledge_topics t JOIN studio.studio_knowledge_watches w ON w.location_id=t.location_id
      AND w.id::text=t.payload#>>'{featureArea,watchId}' AND w.subject_id=t.subject_id AND w.source_type='code_changes'
    WHERE t.location_id=${locationId} AND t.id=${areaId}::uuid`);
  if (!topic) throw new StudioCommandError("This feature area is unavailable.", 404);
  const features = await db.rows<FeatureRow>(Prisma.sql`
    SELECT feature_key,feature,commit_sha,committed_at::text FROM studio.studio_knowledge_code_features
    WHERE location_id=${locationId} AND watch_id=${topic.watch_id}::uuid AND NOT removed AND feature#>>'{area,key}'=${topic.key}
    ORDER BY feature->>'route',feature_key LIMIT 160`);
  const files = new Map<string, { path: string; blob: string }>();
  const codeMap: unknown[] = [];
  let mapBytes = 2;
  for (const row of features) {
    const value = row.feature;
    const featureFiles = Array.isArray(value.files) ? value.files as Array<Record<string, unknown>> : [];
    for (const file of featureFiles) if (typeof file.path === "string" && typeof file.blob === "string" && files.size < 240) files.set(file.path, { path: file.path, blob: file.blob });
    const summary = { key: row.feature_key, route: value.route, title: value.title, kind: value.kind,
      files: featureFiles.map(file => file.path).filter(path => typeof path === "string").slice(0, 40),
      functions: Array.isArray(value.functions) ? value.functions.slice(0, 20) : [], tables: value.tables, sqlFunctions: value.sqlFunctions,
      jobs: value.jobs, handlers: value.handlers, actions: value.actions, open: value.open };
    const size = Buffer.byteLength(JSON.stringify(summary)) + 1;
    if (mapBytes + size > 35_000) break;
    codeMap.push(summary); mapBytes += size;
  }
  const paths = new Set(files.keys());
  const conversations = await db.rows<ConversationRow>(Prisma.sql`
    SELECT r.id::text,r.payload->>'description' AS description,r.payload#>'{importEvidence,conversationTurns}' AS turns
    FROM studio.studio_records r JOIN studio.studio_knowledge_watches w ON w.location_id=r.location_id AND w.id::text=r.payload#>>'{knowledgeWatch,id}'
    WHERE r.location_id=${locationId} AND w.subject_id=${topic.subject_id}::uuid AND w.source_type='agent_conversations'
      AND NOT r.archived AND r.deleted_at IS NULL AND r.payload->>'description' LIKE '%Tool summary]%'
    ORDER BY r.created_at DESC LIMIT 50`);
  return { areaKey: topic.key, codeMap, allowedFiles: [...files.values()], linkedExchanges: linkedConversationExchanges(conversations, paths) };
}

export async function requestKnowledgeFeatureCard(locationId: string, areaId: string, requestId: string = randomUUID()) {
  if (!isKnowledgeId(areaId) || !isKnowledgeId(requestId)) throw new StudioCommandError("Reload before building this card.");
  const access = await requireOwnStudioCommandLocation(locationId);
  return requestKnowledgeFeatureCardForActor(studioDb, access, areaId, requestId);
}

export async function requestKnowledgeFeatureCardForActor(db: StudioDb, access: { locationId: string; app: string; userId: string }, areaId: string, requestId: string = randomUUID()) {
  const context = await buildKnowledgeFeatureCardContext(db, access.locationId, areaId);
  try {
    return await db.call<{ outcome: "queued" | "already_queued" | "already_attempted" | "route_unavailable"; jobId?: string; model?: string; provider?: string }>("studio_request_knowledge_feature_card", {
      p_location: access.locationId, p_app: access.app, p_user: access.userId, p_area: areaId, p_context: context, p_nonce: requestId,
    });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "P0002") throw new StudioCommandError("This feature area or its Local project source is unavailable.", 404);
    if (error instanceof StudioDbError && error.code === "22023") throw new StudioCommandError("This area is too large for one bounded card. Rebuild after the map refreshes.");
    throw error;
  }
}

export async function queueStaleAutomaticFeatureCards(db: StudioDb, access: { locationId: string; app: string; userId: string }, subjectId: string) {
  const rows = await db.rows<{ id: string }>(Prisma.sql`
    SELECT t.id::text FROM studio.studio_knowledge_topics t
    JOIN studio.studio_knowledge_watches w ON w.location_id=t.location_id AND w.id::text=t.payload#>>'{featureArea,watchId}'
    JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id
    WHERE t.location_id=${access.locationId} AND t.subject_id=${subjectId}::uuid AND t.payload ? 'featureArea'
      AND w.source_type='code_changes' AND w.enabled AND w.trust_auto_apply AND b.feature_card_status='stale'
    ORDER BY b.updated_at LIMIT 5`);
  let queued = 0;
  for (const row of rows) {
    const result = await requestKnowledgeFeatureCardForActor(db, access, row.id);
    if (result.outcome === "queued" || result.outcome === "already_queued") queued++;
  }
  return queued;
}

export async function decideKnowledgeFeatureCard(locationId: string, input: { requestId: string; areaId: string; action: "keep" | "skip"; card?: unknown }) {
  if (!isKnowledgeId(input.requestId) || !isKnowledgeId(input.areaId)) throw new StudioCommandError("Reload before reviewing this card.");
  const access = await requireOwnStudioCommandLocation(locationId);
  const card = input.card === undefined ? null : featureCard.parse(input.card);
  return studioDb.call<{ areaId: string; status: string }>("studio_knowledge_feature_card_command", {
    p_location: access.locationId,p_app: access.app,p_user: access.userId,p_request: input.requestId,p_area: input.areaId,p_action: input.action,
    p_card: card,p_brief: card ? featureCardMarkdown(card) : null,
  });
}

export async function cancelKnowledgeFeatureCards(locationId: string, subjectId: string) {
  if (!isKnowledgeId(subjectId)) throw new StudioCommandError("Reload before cancelling.");
  const access = await requireOwnStudioCommandLocation(locationId);
  return studioDb.call<number>("studio_cancel_knowledge_feature_cards", { p_location: access.locationId,p_app: access.app,p_user: access.userId,p_subject: subjectId });
}

/** Quick test now builds the area most touched by recent collected commits. */
export async function quickTestKnowledgeFeatureCard(locationId: string, subjectId: string, watchId: string, requestId: string = randomUUID()) {
  const area = await studioDb.one<{ id: string }>(Prisma.sql`
    WITH selected AS (SELECT target->>'repoPath' AS path FROM studio.studio_knowledge_watches WHERE location_id=${locationId} AND id=${watchId}::uuid AND subject_id=${subjectId}::uuid),
    code_watch AS (SELECT w.id FROM studio.studio_knowledge_watches w,selected s WHERE w.location_id=${locationId} AND w.subject_id=${subjectId}::uuid
      AND w.source_type='code_changes' AND w.target->>'repoPath'=s.path ORDER BY w.id LIMIT 1)
    SELECT t.id::text FROM studio.studio_knowledge_topics t
    JOIN studio.studio_knowledge_code_features f ON f.location_id=t.location_id AND f.watch_id=(SELECT id FROM code_watch) AND NOT f.removed
      AND f.feature#>>'{area,key}'=t.payload#>>'{featureArea,key}'
    LEFT JOIN studio.studio_knowledge_code_commits c ON c.location_id=f.location_id AND c.watch_id=f.watch_id
      AND c.change->'affected' ? f.feature_key
    WHERE t.location_id=${locationId} AND t.subject_id=${subjectId}::uuid AND t.payload ? 'featureArea'
    GROUP BY t.id ORDER BY count(c.commit_sha) DESC,max(c.committed_at) DESC NULLS LAST,t.id LIMIT 1`);
  if (!area) throw new StudioCommandError("Run Code and commits once to build the Knowledge map first.", 409);
  return requestKnowledgeFeatureCard(locationId, area.id, requestId);
}
