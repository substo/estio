import { Prisma } from "@prisma/client";
import type { StudioAccess } from "./access";
import { StudioDbError } from "./db";
import { conversationMatch, conversationThreadRead, relevantExchange, type ConversationThreadRead } from "./knowledge-conversation-learning-policy";
import { studioDb } from "./studio-db";

export type TopicLearningStatus = { lastLearned: string | null; newConversations: number };
export type ConversationLearningStatus = {
  state: "preparing" | "ready" | "none" | "stopped" | "missing" | "ambiguous";
  applied?: number; continuing?: boolean; detail?: string;
  read?: ConversationThreadRead;
  proposed: number; subjectId: string; href: string; choices?: Array<{ title: string; ref: string }>;
};

export function learningError(error: unknown) {
  if (error instanceof StudioDbError) {
    if (error.code === "P0002") return "That topic is not part of this subject, so learning did not start.";
    if (error.code === "KW004") return "Configure a Local project on your paired Mac first.";
    if (error.code === "P2015") return "Learning is already running. Review its results when it finishes.";
    if (error.code === "42501") return "A Location owner or admin is required.";
  }
  return "Could not start conversation learning.";
}

export function requestConversationLearning(access: StudioAccess, subjectId: string, requestId: string, scope: { topic: string } | { ref: string; topicId?: string | null }) {
  return studioDb.call<string>("studio_request_conversation_learning", {
    p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_subject: subjectId,
    p_request: requestId, p_topic: "topic" in scope ? scope.topic : scope.topicId ?? null, p_ref: "ref" in scope ? scope.ref : null,
  });
}

export async function readConversationLearning(access: StudioAccess, requests: string[]) {
  if (!requests.length) return new Map<string, ConversationLearningStatus>();
  const rows = await studioDb.rows<{ id: string; subject_id: string; enabled: boolean; last_error: string | null;
    proposed: number; first: string | null; thread_read: unknown; resolution: { status?: string; choices?: unknown[] } | null }>(Prisma.sql`
    SELECT w.id::text, w.subject_id::text, w.enabled,w.last_error,w.target->'_learningResolution' AS resolution,
      u.proposed,u.first,w.target#>'{_watch,threadRead}' AS thread_read
    FROM studio.studio_knowledge_watches w
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS proposed, min(x.id::text) AS first FROM studio.studio_knowledge_updates x
      WHERE x.location_id=w.location_id AND x.subject_id=w.subject_id AND x.status='proposed'
        AND x.evidence_refs @> jsonb_build_array(jsonb_build_object('watchId',w.id))
    ) u
    WHERE w.location_id=${access.locationId} AND w.id=ANY(${requests}::uuid[]) AND w.target ? '_learning'
      AND w.target#>>'{_watch,actor}'=${access.userId} AND w.target#>>'{_watch,app}'=${access.app}`);
  return new Map(rows.map(row => {
    const choices = row.resolution?.choices?.slice(0, 3).flatMap(raw => {
      const match = conversationMatch.safeParse(raw);
      return match.success ? [match.data] : [];
    });
    const state = row.enabled ? "preparing" : row.last_error ? "stopped"
      : row.resolution?.status === "missing" ? "missing" : row.resolution?.status === "ambiguous" ? "ambiguous" : row.proposed ? "ready" : "none";
    const read = conversationThreadRead.safeParse(row.thread_read).data;
    return [row.id, { state, read, proposed: row.proposed, subjectId: row.subject_id, choices,
      href: `/studio/knowledge/subjects/${row.subject_id}?update=${row.first ?? "next"}` }] as const;
  }));
}

export async function readTopicLearning(access: StudioAccess, subjectId: string, topics: { id: string; name: string; route?: string | null }[]) {
  const { locationId, userId, app } = access;
  const [source, saved, indexed, takeaways] = await Promise.all([
    studioDb.one(Prisma.sql`SELECT id FROM studio.studio_knowledge_watches WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid
      AND source_type='agent_conversations' AND NOT target ? '_learning' AND target#>>'{_watch,actor}'=${userId} AND target#>>'{_watch,app}'=${app} LIMIT 1`),
    studioDb.rows<{ id: string; at: Date }>(Prisma.sql`SELECT target#>>'{_learning,topicId}' AS id,max(last_checked_at) AS at
      FROM studio.studio_knowledge_watches WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid
      AND target#>>'{_learning,kind}'='topic' AND NOT enabled AND last_error IS NULL AND last_checked_at IS NOT NULL
      AND target#>>'{_watch,actor}'=${userId} AND target#>>'{_watch,app}'=${app} GROUP BY 1`),
    studioDb.rows<{ conversation: string; at: Date; head: string }>(Prisma.sql`SELECT conversation,at,head
      FROM studio.studio_conversation_exchange_heads WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid
        AND at>=clock_timestamp()-interval '90 days' ORDER BY at DESC LIMIT 2000`),
    studioDb.rows<{ topic_id: string; statement: string }>(Prisma.sql`SELECT t.id AS topic_id,i.statement
      FROM studio.studio_knowledge_topics t CROSS JOIN LATERAL (
        SELECT left(i.statement,500) AS statement FROM studio.studio_knowledge_statement_heads i
        WHERE i.location_id=t.location_id AND i.topic_id=t.id AND i.status='approved' AND i.superseded_by IS NULL
        ORDER BY valid_from DESC NULLS LAST,id LIMIT 10
      ) i WHERE t.location_id=${locationId} AND t.subject_id=${subjectId}::uuid`),
  ]);
  if (!source) return null;
  const previous = new Map(saved.map(row => [row.id, new Date(row.at)]));
  const terms = new Map<string, string[]>();
  for (const item of takeaways) {
    const values = terms.get(item.topic_id) ?? [];
    values.push(item.statement);
    terms.set(item.topic_id, values);
  }
  return Object.fromEntries(topics.map(topic => {
    const last = previous.get(topic.id);
    const hints = [topic.name, ...(topic.route ? [topic.route] : []), ...(terms.get(topic.id) ?? [])];
    const matches = indexed.filter(item => (!last || item.at > last) && relevantExchange(item.head, hints));
    return [topic.id, { lastLearned: last?.toISOString() ?? null, newConversations: new Set(matches.map(item => item.conversation)).size }];
  })) as Record<string, TopicLearningStatus>;
}

export function requestProjectTopic(access: StudioAccess, subjectId: string, topicId: string, requestId: string, sourceId: string) {
  return studioDb.call<{ outcome: string }>("studio_start_knowledge_project_topic", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId,
    p_request: requestId, p_topic: topicId, p_source: sourceId,
  });
}

export async function readProjectTopicStatus(access: StudioAccess, requestId: string): Promise<ConversationLearningStatus | null> {
  const row = await studioDb.one<{ subject_id: string; status: string; error: string | null; pending: number;
    first: string | null; applied: number; continuing: boolean; awaiting: boolean; limited: boolean; scope_available: boolean }>(Prisma.sql`
    SELECT j.payload->>'subjectId' AS subject_id,j.status,j.last_error_code AS error,
      count(c.id) FILTER (WHERE c.status='pending')::int AS pending,
      min(c.id::text) FILTER (WHERE c.status='pending') AS first,
      count(c.id) FILTER (WHERE c.status='applied')::int AS applied,
      coalesce(j.result#>>'{projectOverview,exchangesPending}'='true' OR j.result#>>'{projectOverview,historyPending}'='true'
        OR (j.result#>>'{projectOverview,remaining}')::int>0,false) AS continuing,
      j.result#>>'{projectOverview,awaitingReply}'='true' AS awaiting,
      j.result#>>'{projectOverview,conversationState}'='limited' AS limited,
      EXISTS (SELECT FROM studio.studio_knowledge_subject_sources s JOIN studio.studio_devices d ON d.id=j.device_id
        WHERE s.location_id=j.location_id AND s.id::text=j.payload#>>'{projectAccess,id}'
          AND s.enabled AND s.binned_at IS NULL AND s.retired_at IS NULL AND s.detached_at IS NULL
          AND s.locator->'grant'=j.payload->'projectAccess' AND s.locator->>'deviceConfigVersion'=d.config_version::text
          AND d.revoked_at IS NULL AND (NOT d.desired_config ? 'knowledgeRepositories'
            OR (d.desired_config->'knowledgeRepositories') ? (j.payload#>>'{projectAccess,policy,root}'))) AS scope_available
    FROM studio.studio_knowledge_commands cmd JOIN studio.studio_jobs j
      ON (j.location_id,j.id::text)=(cmd.location_id,cmd.result->>'jobId')
    LEFT JOIN studio.studio_knowledge_changes c ON (c.location_id,c.receipt->>'sourceIntakeJobId')=(j.location_id,j.id::text)
    WHERE cmd.location_id=${access.locationId} AND cmd.request_id=${requestId}::uuid
      AND cmd.request @> ${JSON.stringify({ actor: access.userId, app: access.app, action: "knowledge.learn_project_topic" })}::jsonb
    GROUP BY j.id`);
  if (!row) return null;
  const detail = row.error === "knowledge_exchange_too_large" || row.error === "knowledge_context_limit"
    ? "The whole exchange exceeds the available model context. Its position is saved at the previous exchange."
    : row.error === "knowledge_conversation_scan_limit" ? "The conversation exceeds the local scan limit. Its position has not advanced."
    : row.error === "knowledge_conversation_unavailable" ? "An approved conversation could not be read. Its position has not advanced."
    : row.error === "knowledge_project_scope" || row.status !== "succeeded" && !row.scope_available ? "Project access changed. Check the saved project scope before trying again."
    : row.awaiting ? "An unfinished conversation is waiting for its final reply."
    : row.limited ? "The conversation index reached its recent-session limit." : undefined;
  return { state: row.status === "succeeded" ? row.pending ? "ready" : "none" :
    row.scope_available && (row.status === "queued" || row.status === "running") ? "preparing" : "stopped",
    applied: row.applied, continuing: row.continuing, detail, proposed: row.pending, subjectId: row.subject_id,
    href: `/studio/knowledge/subjects/${row.subject_id}?update=${row.first ?? "next"}` };
}
