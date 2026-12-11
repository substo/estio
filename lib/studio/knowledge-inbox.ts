import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { readSourcePresentations } from "./knowledge-screens-data";
import {
  INBOX_HISTORY_DAYS, UPDATE_KIND_SQL, inboxKinds, inboxSummary, updateKind,
  type InboxFacets, type InboxFilters, type InboxKind, type InboxRow, type InboxView,
} from "./knowledge-inbox-policy";
import { studioDb } from "./studio-db";

type Raw = {
  id: string; subjectId: string; topicId: string | null; action: string; operation: string | null; retiring: number;
  summary: string | null; statement: string | null; proposedPath: string[] | null; authority: InboxRow["authority"]; status: string;
  unconfirmed: boolean | null; createdAt: string; decidedAt: string | null; undoneAt: string | null; sourceId: string | null;
};

const viewCondition = (view: InboxView) => {
  switch (view) {
    case "review": return Prisma.sql`u.status='proposed'`;
    case "auto": return Prisma.sql`u.status='auto_applied' AND u.decided_at>clock_timestamp()-make_interval(days=>${INBOX_HISTORY_DAYS}::int)`;
    case "kept": return Prisma.sql`u.status='applied' AND u.decided_at>clock_timestamp()-make_interval(days=>${INBOX_HISTORY_DAYS}::int)`;
  }
};

/** The source an update cites: a saved evidence row's source, or the source named in the proposal. */
const SOURCE_REF = Prisma.sql`
  (SELECT coalesce(r->>'sourceId',e.source_id::text) FROM jsonb_array_elements(u.evidence_refs) r
   LEFT JOIN studio.studio_knowledge_evidence e ON e.location_id=u.location_id AND e.id::text=r->>'evidenceId'
   ORDER BY coalesce(r->>'sourceId',e.source_id::text) LIMIT 1)`;

/** Updates that cite the source by ID, whether it is a Library record, an excerpt or a subject source. */
const sourceCondition = (source: string) => Prisma.sql`EXISTS (
  SELECT 1 FROM jsonb_array_elements(u.evidence_refs) r
  LEFT JOIN studio.studio_knowledge_evidence e ON e.location_id=u.location_id AND e.id::text=r->>'evidenceId'
  LEFT JOIN studio.studio_knowledge_excerpts x ON x.location_id=u.location_id AND x.id::text=coalesce(r->>'sourceId',e.source_id::text)
  WHERE coalesce(r->>'sourceId',e.source_id::text)=${source} OR x.source_id::text=${source})`;

const kindSql = Prisma.raw(UPDATE_KIND_SQL);
const base = (locationId: string) => Prisma.sql`u.location_id=${locationId} AND u.status NOT IN ('staged','superseded')`;

export type InboxData = {
  rows: InboxRow[];
  facets: InboxFacets;
  /** Tab counts: to review, applied automatically, kept by you. */
  counts: Record<InboxView, number>;
  /** What the agent applied recently, for the empty state. */
  recentAuto: InboxRow[];
  canDecide: boolean;
};

/** Topic names from just below the subject to each topic, for every subject that appears. */
async function topicPaths(locationId: string, subjectIds: readonly string[]) {
  const names = new Map<string, string>();
  const paths = new Map<string, string[]>();
  if (!subjectIds.length) return { names, paths };
  const topics = await studioDb.rows<{ id: string; parentId: string | null; subjectId: string; name: string | null }>(Prisma.sql`
    SELECT id,parent_id AS "parentId",subject_id AS "subjectId",payload->>'name' AS name
    FROM studio.studio_knowledge_topics WHERE location_id=${locationId} AND subject_id=ANY(${[...subjectIds]}::uuid[])`);
  const byId = new Map(topics.map(topic => [topic.id, topic]));
  for (const topic of topics) {
    if (topic.id === topic.subjectId) { names.set(topic.id, topic.name ?? "Subject"); continue; }
    const path: string[] = [];
    for (let at: typeof topic | undefined = topic, guard = 0; at && at.id !== at.subjectId && guard < 12; at = at.parentId ? byId.get(at.parentId) : undefined, guard += 1) path.unshift(at.name ?? "");
    paths.set(topic.id, path);
  }
  return { names, paths };
}

async function toRows(locationId: string, raw: readonly Raw[]): Promise<InboxRow[]> {
  const { names, paths } = await topicPaths(locationId, [...new Set(raw.map(row => row.subjectId))]);
  const sources = await readSourcePresentations(locationId, [...new Set(raw.flatMap(row => row.sourceId ? [row.sourceId] : []))]);
  return raw.map(row => {
    const kind = updateKind(row.action, row.operation);
    return {
      id: row.id, subjectId: row.subjectId, subjectName: names.get(row.subjectId) ?? "Subject",
      path: (row.topicId ? paths.get(row.topicId) : undefined) ?? row.proposedPath ?? [],
      kind, summary: inboxSummary({ kind, summary: row.summary, statement: row.statement, retiring: row.retiring }),
      sourceId: row.sourceId, sourceTitle: row.sourceId ? sources.get(row.sourceId)?.title ?? null : null,
      authority: row.authority, status: row.status, createdAt: row.createdAt, decidedAt: row.decidedAt, undoneAt: row.undoneAt,
      unconfirmed: Boolean(row.unconfirmed),
    };
  });
}

const select = Prisma.sql`
  u.id,u.subject_id AS "subjectId",coalesce(u.topic_id,ti.topic_id) AS "topicId",u.action,u.pilot_change#>>'{input,operation}' AS operation,
  jsonb_array_length(coalesce(u.pilot_change->'retiring','[]'::jsonb)) AS retiring,
  nullif(btrim(u.proposed_summary),'') AS summary,coalesce(u.proposed_statement,ti.statement) AS statement,
  u.proposed_topic_path AS "proposedPath",u.authority,u.status,u.unconfirmed,u.created_at AS "createdAt",
  u.decided_at AS "decidedAt",u.undone_at AS "undoneAt",${SOURCE_REF} AS "sourceId"`;
const from = Prisma.sql`FROM studio.studio_knowledge_updates u
  LEFT JOIN studio.studio_knowledge_insights ti ON ti.location_id=u.location_id AND ti.id=u.target_insight_id`;

export async function loadInbox(locationId: string, filters: InboxFilters): Promise<InboxData | null> {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const where = Prisma.sql`${base(locationId)} AND ${viewCondition(filters.view)}
    ${filters.subject ? Prisma.sql`AND u.subject_id=${filters.subject}::uuid` : Prisma.empty}
    ${filters.kind ? Prisma.sql`AND ${kindSql}=${filters.kind}` : Prisma.empty}
    ${filters.source ? Prisma.sql`AND ${sourceCondition(filters.source)}` : Prisma.empty}`;
  const viewOnly = Prisma.sql`${base(locationId)} AND ${viewCondition(filters.view)}`;
  const [raw, counts, subjectFacets, kindFacets, sourceFacets, autoRaw] = await Promise.all([
    studioDb.rows<Raw>(Prisma.sql`SELECT ${select} ${from} WHERE ${where}
      ORDER BY ${filters.view === "review" ? Prisma.sql`u.created_at` : Prisma.sql`u.decided_at`} DESC,u.id DESC`),
    studioDb.rows<{ view: InboxView; total: number }>(Prisma.sql`
      SELECT CASE u.status WHEN 'proposed' THEN 'review' WHEN 'auto_applied' THEN 'auto' ELSE 'kept' END AS view,count(*)::int AS total
      FROM studio.studio_knowledge_updates u WHERE ${base(locationId)} AND (u.status='proposed'
        OR u.status IN ('auto_applied','applied') AND u.decided_at>clock_timestamp()-make_interval(days=>${INBOX_HISTORY_DAYS}::int)) GROUP BY 1`),
    studioDb.rows<{ id: string; name: string; count: number }>(Prisma.sql`
      SELECT u.subject_id AS id,s.payload->>'name' AS name,count(*)::int AS count FROM studio.studio_knowledge_updates u
      JOIN studio.studio_knowledge_topics s ON s.location_id=u.location_id AND s.id=u.subject_id
      WHERE ${viewOnly} GROUP BY u.subject_id,s.payload->>'name' ORDER BY lower(s.payload->>'name')`),
    studioDb.rows<{ kind: InboxKind; count: number }>(Prisma.sql`
      SELECT ${kindSql} AS kind,count(*)::int AS count FROM studio.studio_knowledge_updates u WHERE ${viewOnly} GROUP BY 1`),
    studioDb.rows<{ id: string; count: number }>(Prisma.sql`
      SELECT src.id,count(DISTINCT u.id)::int AS count
      FROM studio.studio_knowledge_updates u
      CROSS JOIN LATERAL jsonb_array_elements(u.evidence_refs) r
      LEFT JOIN studio.studio_knowledge_evidence e ON e.location_id=u.location_id AND e.id::text=r->>'evidenceId'
      LEFT JOIN studio.studio_knowledge_excerpts x ON x.location_id=u.location_id AND x.id::text=coalesce(r->>'sourceId',e.source_id::text)
      CROSS JOIN LATERAL (VALUES (coalesce(r->>'sourceId',e.source_id::text)), (x.source_id::text)) src(id)
      WHERE ${viewOnly} AND src.id IS NOT NULL GROUP BY src.id ORDER BY count DESC,src.id`),
    filters.view === "review" ? studioDb.rows<Raw>(Prisma.sql`SELECT ${select} ${from}
      WHERE ${base(locationId)} AND ${viewCondition("auto")} AND u.undone_at IS NULL ORDER BY u.decided_at DESC,u.id DESC LIMIT 5`) : Promise.resolve([] as Raw[]),
  ]);
  const sourceTitles = await readSourcePresentations(locationId, sourceFacets.map(source => source.id));
  const selectedSource = filters.source && !sourceFacets.some(source => source.id === filters.source) ? await readSourcePresentations(locationId, [filters.source]) : null;
  const [rows, recentAuto] = await Promise.all([toRows(locationId, raw), toRows(locationId, autoRaw)]);
  const total = (type: InboxView) => counts.find(entry => entry.view === type)?.total ?? 0;
  return {
    rows, recentAuto, canDecide: access.role === "ADMIN",
    counts: { review: total("review"), auto: total("auto"), kept: total("kept") },
    facets: {
      subjects: subjectFacets,
      kinds: inboxKinds.flatMap(kind => { const found = kindFacets.find(entry => entry.kind === kind); return found ? [found] : []; }),
      sources: [
        ...sourceFacets.map(source => ({ id: source.id, title: sourceTitles.get(source.id)?.title ?? "Saved source", count: source.count })),
        ...selectedSource && filters.source ? [{ id: filters.source, title: selectedSource.get(filters.source)?.title ?? "Saved source", count: 0 }] : [],
      ],
    },
  };
}

/** How many updates wait for review. This is the badge count; it reads one number. */
export async function inboxPendingCount(locationId: string): Promise<number> {
  const access = await getStudioAccess(locationId);
  if (!access) return 0;
  const [row] = await studioDb.rows<{ total: number }>(Prisma.sql`
    SELECT count(*)::int AS total FROM studio.studio_knowledge_updates u WHERE ${base(locationId)} AND u.status='proposed'`);
  return row?.total ?? 0;
}

export type PendingMarkers = { byTakeaway: Record<string, string>; byTopic: Record<string, Array<{ id: string; summary: string }>>; total: number };

/** Which takeaways and topics of a subject have a pending update, so the subject page can point at the inbox. */
export async function listPendingMarkers(locationId: string, subjectId: string): Promise<PendingMarkers> {
  const rows = await studioDb.rows<{ id: string; target: string | null; topicId: string | null; summary: string | null; statement: string | null }>(Prisma.sql`
    SELECT u.id,u.target_insight_id AS target,coalesce(u.topic_id,ti.topic_id) AS "topicId",nullif(btrim(u.proposed_summary),'') AS summary,u.proposed_statement AS statement
    ${from} WHERE ${base(locationId)} AND u.status='proposed' AND u.subject_id=${subjectId}::uuid ORDER BY u.created_at DESC,u.id`);
  const markers: PendingMarkers = { byTakeaway: {}, byTopic: {}, total: rows.length };
  for (const row of rows) {
    if (row.target) markers.byTakeaway[row.target] ??= row.id;
    else if (row.topicId) markers.byTopic[row.topicId] = [...markers.byTopic[row.topicId] ?? [], { id: row.id, summary: row.summary ?? row.statement ?? "New takeaway" }];
  }
  return markers;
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
