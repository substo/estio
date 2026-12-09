import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { StudioCommandError } from "./command-error";
import { StudioDbError, type StudioDb } from "./db";
import { evidenceAsRecords } from "./knowledge-evidence-sql";
import { areaLinkPaths, selectLinkedExchanges, toolSummaryTouchesPaths } from "./knowledge-feature-card-policy";

interface FeatureRow { feature_key: string; feature: Record<string, unknown>; commit_sha: string; committed_at: string }
interface ConversationRow { id: string; description: string; turns: unknown }

const header = /^\[(Claude Code|Codex|T3 Code) · [^·]+ · (\d{4}-\d\d-\d\dT[^ ]+) · (User|Assistant final|Tool summary)\]\n([\s\S]*?)(?=^\[(?:Claude Code|Codex|T3 Code) · |$)/gm;
type Exchange = { recordId: string; messages: Array<{ recordId: string; timestamp: string; role: "user" | "assistant"; text: string }> };
/** Whole exchanges only: an exchange is linked when its tool summary touches the area's files. The size bound falls between exchanges. */
function linkedConversationExchanges(rows: ConversationRow[], paths: Set<string>, maxBytes = 22_000) {
  const exchanges: Exchange[] = [];
  for (const row of rows) {
    let active: Exchange | null = null; let touched = false;
    const flush = () => {
      if (!active || !touched || !active.messages.some(message => message.role === "assistant")) return true;
      exchanges.push(active); return true;
    };
    for (const match of row.description.matchAll(header)) {
      const kind = match[3];
      if (kind === "User") {
        flush();
        active = { recordId: row.id, messages: [{ recordId: row.id, timestamp: match[2], role: "user", text: match[4].trim() }] }; touched = false;
      } else if (kind === "Assistant final" && active) {
        active.messages.push({ recordId: row.id, timestamp: match[2], role: "assistant", text: match[4].trim() });
      } else if (kind === "Tool summary" && active) touched ||= toolSummaryTouchesPaths(match[4], paths);
    }
    if (!flush()) break;
  }
  return selectLinkedExchanges(exchanges, maxBytes);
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
    if (mapBytes + size > 30_000) break;
    codeMap.push(summary); mapBytes += size;
  }
  const paths = areaLinkPaths(topic.key, files.keys());
  const pages = features.filter(row => row.feature.kind === "page").map(row => ({ route: row.feature.route, title: row.feature.title })).slice(0, 40);
  const children = await db.rows<{ key: string; name: string }>(Prisma.sql`
    SELECT payload#>>'{featureArea,key}' AS key,payload->>'name' AS name FROM studio.studio_knowledge_topics
    WHERE location_id=${locationId} AND subject_id=${topic.subject_id}::uuid AND payload#>>'{featureArea,key}' LIKE ${topic.key + "/%"} ORDER BY 2 LIMIT 8`);
  const conversations = await db.rows<ConversationRow>(Prisma.sql`
    SELECT r.id::text,r.payload->>'description' AS description,r.payload#>'{importEvidence,conversationTurns}' AS turns
    FROM ${evidenceAsRecords} r JOIN studio.studio_knowledge_watches w ON w.location_id=r.location_id AND w.id::text=r.payload#>>'{knowledgeWatch,id}'
    WHERE r.location_id=${locationId} AND w.subject_id=${topic.subject_id}::uuid AND w.source_type='agent_conversations'
      AND NOT r.archived AND r.deleted_at IS NULL AND r.payload->>'description' LIKE '%Tool summary]%'
    ORDER BY r.created_at DESC LIMIT 150`);
  return { areaKey: topic.key, ...(children.length ? { kind: "parent", subAreas: children } : {}), pages, codeMap, allowedFiles: [...files.values()], linkedExchanges: linkedConversationExchanges(conversations, paths) };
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

