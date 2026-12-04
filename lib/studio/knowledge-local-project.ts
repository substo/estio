import { Prisma } from "@prisma/client";
import type { StudioDb } from "./db";
import type { KnowledgeWatch } from "./knowledge-base";
import { conversationLearningScope } from "./knowledge-conversation-learning-policy";
import type { ConversationTurn } from "./knowledge-conversations-policy";
import { LOCAL_PROJECT_REVISED_MAX, localProjectResult } from "./knowledge-local-project-policy";
import { StudioJobError } from "./worker/handlers";

type Fence = { p_location: string; p_watch: unknown; p_token: unknown; p_worker_lease: string };
type ProjectJob = { id: string; status: string; result: unknown };
type CurrentItem = { id: string; statement: string; version: string; topicId: string | null; topic: string[] };
type Subtopic = { id: string; path: string[] };
type ComparisonContext = { current: CurrentItem[]; subtopics: Subtopic[]; overview: string };

/** Longest total statement text sent as comparison context, and the most items. Whole takeaways only: a revision needs the full saved text. */
const CONTEXT_CHARS = 36_000;
const CONTEXT_ITEMS = 40;

/**
 * What the model compares with: every approved takeaway in the focused topic's whole subtree (the subject when nothing is
 * focused), the topics they sit in, and the subject overview. Findings that match by wording come first, so a tight budget
 * drops the least related takeaways. A topic root rarely holds takeaways itself, so only the subtree can show what is known.
 */
export async function loadComparisonContext(db: StudioDb, location: string, subject: string, focus: string | null, phrases: string[]): Promise<ComparisonContext> {
  const root = focus ?? subject;
  const tree = Prisma.sql`
    WITH RECURSIVE tree AS (
      SELECT id, ARRAY[]::text[] AS path, ARRAY[id] AS ids FROM studio.studio_knowledge_topics
      WHERE id=${subject}::uuid AND location_id=${location} AND subject_id=id
      UNION ALL
      SELECT t.id, tree.path || (t.payload->>'name'), tree.ids || t.id
      FROM studio.studio_knowledge_topics t JOIN tree ON t.parent_id=tree.id
      WHERE t.location_id=${location} AND t.subject_id=${subject}::uuid AND cardinality(tree.path)<8
    ), scope AS (SELECT id, path FROM tree WHERE ${root}::uuid = ANY(ids))`;
  const topics = await db.rows<{ id: string; path: string[] }>(Prisma.sql`${tree}
    SELECT id, ARRAY(SELECT left(label,120) FROM unnest(path) label) AS path
    FROM scope WHERE cardinality(path)>0 ORDER BY path LIMIT 60`);
  const ranked = phrases.length ? await db.rows<{ id: string }>(Prisma.sql`
    SELECT (hit->>'id')::uuid AS id
    FROM jsonb_array_elements_text(${JSON.stringify(phrases)}::jsonb) q(phrase)
    CROSS JOIN LATERAL jsonb_array_elements(
      studio.studio_search_knowledge(${location},q.phrase,${subject}::uuid,NULL)->'takeaways'
    ) WITH ORDINALITY AS item(hit,rank)
    GROUP BY hit->>'id' ORDER BY min(rank)`) : [];
  const rank = new Map(ranked.map((row, index) => [row.id, index]));
  const takeaways = await db.rows<CurrentItem>(Prisma.sql`${tree}
    SELECT i.id, i.statement, i.version::text AS version, i.topic_id AS "topicId",
      ARRAY(SELECT left(label,120) FROM unnest(scope.path) label) AS topic
    FROM studio.studio_knowledge_insights i JOIN scope ON scope.id=i.topic_id
    WHERE i.location_id=${location} AND i.subject_id=${subject}::uuid AND i.status='approved' AND i.superseded_by IS NULL AND char_length(i.statement)<=${LOCAL_PROJECT_REVISED_MAX}
    ORDER BY scope.path, i.id`);
  const ordered = [...takeaways].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  const current: CurrentItem[] = [];
  let chars = 0;
  for (const item of ordered) {
    const cost = Buffer.byteLength(JSON.stringify(item));
    if (current.length >= CONTEXT_ITEMS || chars + cost > CONTEXT_CHARS) continue;
    chars += cost;
    current.push(item);
  }
  const layers = await db.rows<{ topic: string; headline: string; summary: string }>(Prisma.sql`
    SELECT b.topic_id::text AS topic, b.headline, b.summary FROM studio.studio_knowledge_briefs b
    WHERE b.location_id=${location} AND b.topic_id IN (${subject}::uuid, ${root}::uuid) AND b.headline<>''
    ORDER BY (b.topic_id=${subject}::uuid) DESC`);
  const overview = [...new Map(layers.map(layer => [layer.topic, layer])).values()]
    .map(layer => `${layer.topic === subject ? "Subject" : "Topic"}: ${layer.headline}. ${layer.summary}`).join("\n").slice(0, 1500);
  return { current, subtopics: topics, overview };
}

export async function runLocalKnowledgePart(db: StudioDb, input: {
  fence: Fence; watch: KnowledgeWatch; actorId: string; collectionId: string;
  recordId: string; fingerprint: string; turns: ConversationTurn[];
}) {
  const { fence, watch, actorId, collectionId, recordId, fingerprint } = input;
  const location = fence.p_location;
  const token = String(fence.p_token);
  const subject = watch.subject_id;
  const turns = input.turns.filter(turn => turn.role !== "tool");
  if (!turns.length) return true;
  const scope = conversationLearningScope.safeParse(watch.target._learning).data;
  const topicId = scope?.topicId ?? null;
  const topic = scope?.kind === "topic" ? scope : undefined;
  const failure = (message: string) => new StudioJobError("knowledge_local_project_unavailable", message, false);
  const key = `knowledge-local-project:${token}:${fingerprint}`;
  const prior = (phase: string) => db.one<ProjectJob>(Prisma.sql`
    SELECT id,status,result FROM studio.studio_jobs WHERE location_id=${location}
    AND kind='studio.knowledge_repository' AND idempotency_key=${key + ":" + phase}`);
  const queue = async (extraction: string | null, known: ComparisonContext) => {
    const { resolveLocationAiRoute, toStudioTextRoute } = await import("../ai/location-ai-route");
    const decision = await resolveLocationAiRoute(location, "knowledge_local_project", { background: true, actorId, authorizedBackgroundMac: true });
    if (!decision.candidates.length) throw failure(decision.stopReason ?? "Choose a ready Mac subscription in the Research AI order.");
    const route = toStudioTextRoute(decision);
    const topics = await db.one<{ name: string; paths: string[][]; focused_name: string | null }>(Prisma.sql`
      WITH RECURSIVE tree AS (
        SELECT id, payload->>'name' AS name, ARRAY[]::text[] AS path FROM studio.studio_knowledge_topics
        WHERE id=${subject}::uuid AND location_id=${location}
        UNION ALL
        SELECT t.id, tree.name, tree.path || (t.payload->>'name')
        FROM studio.studio_knowledge_topics t JOIN tree ON t.parent_id=tree.id
        WHERE t.location_id=${location} AND cardinality(tree.path)<8
          AND t.subject_id=${subject}::uuid
          AND coalesce(t.payload->>'name','') !~* '^(api|implementation|history)$'
      )
      SELECT max(name) AS name, coalesce(jsonb_agg(path ORDER BY path) FILTER (WHERE cardinality(path)>0),'[]') AS paths,
        (SELECT payload->>'name' FROM studio.studio_knowledge_topics
         WHERE location_id=${location} AND subject_id=${subject}::uuid AND id=${topicId}::uuid) AS focused_name
      FROM (SELECT * FROM tree ORDER BY path LIMIT 121) topics`);
    const topicTerms = topic?.terms ?? (topics?.focused_name ? [topics.focused_name.slice(0, 500)] : undefined);
    return db.call<ProjectJob | null>("studio_knowledge_local_project_job", {
      ...fence, p_collection: collectionId, p_record: recordId, p_extraction: extraction, p_part: fingerprint,
      p_turns: extraction ? null : turns,
      p_context: { subject: (topics?.name ?? "Knowledge").slice(0, 200),
        topics: topicTerms ? [[topicTerms[0].slice(0, 120)]] : (topics?.paths ?? []).map(path => path.map(label => label.slice(0, 120))),
        ...(topicTerms ? { topic: topicTerms } : {}), current: known.current,
        ...(known.overview ? { overview: known.overview } : {}), ...(known.subtopics.length ? { subtopics: known.subtopics } : {}) },
      p_route: route,
    });
  };
  const waiting = (job: ProjectJob | null, stage: string) => {
    if (!job) throw failure("The source changed while it was being checked.");
    if (job.status === "queued" || job.status === "running") return true;
    if (job.status !== "succeeded") throw failure(`Your Mac could not finish ${stage} for this conversation.`);
    return false;
  };
  const extraction = await prior("extract") ?? await queue(null, await loadComparisonContext(db, location, subject, topicId, []));
  if (waiting(extraction, "checking product knowledge") || !extraction) return false;
  const findings = localProjectResult.parse(extraction.result).items.filter(item => item.action !== "skip");
  if (!findings.length) return true;
  let comparison = await prior("compare");
  if (!comparison) {
    const phrases = [...new Set(findings.flatMap(item => [item.statement, item.topic.at(-1)!]))];
    const known = await loadComparisonContext(db, location, subject, topicId, phrases);
    comparison = await queue(extraction.id, known);
  }
  if (waiting(comparison, "comparing product knowledge") || !comparison) return false;
  localProjectResult.parse(comparison.result);
  if (!await db.call<boolean>("studio_save_knowledge_local_project", { ...fence, p_comparison: comparison.id })) {
    throw failure("The source evidence changed before its proposed updates could be saved.");
  }
  return true;
}
