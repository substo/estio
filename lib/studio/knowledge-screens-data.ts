import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess, type StudioAccess } from "./access";
import { listUpdates, type KnowledgeEntityKind, type KnowledgeEntityRole, type KnowledgeUpdate, type KnowledgeUpdateFilters, type KnowledgeWatch } from "./knowledge-base";
import type { KnowledgeAuthority, KnowledgeLens } from "./knowledge-base-policy";
import type { KnowledgeInsightStatus } from "./knowledge";
import { lensLabels, parseBriefCitations } from "./knowledge-screens-presenter";
import { evidenceHref } from "./knowledge-evidence-policy";
import { knowledgeReader, readableSavedEvidence, savedEvidenceInScope, savedEvidenceSources, savedEvidenceStatus, sharedStatement } from "./knowledge-reader-sql";
import { cleanReadingLevels, stripCitationTokens, type ReadingLevels, type ReadingLevelReview } from "./knowledge-reading-levels-policy";
import { studioDb } from "./studio-db";

export interface KnowledgeEntity {
  id: string;
  name: string;
  kind: KnowledgeEntityKind;
  role: KnowledgeEntityRole;
}

export interface KnowledgeScreenEvidence {
  id: string | null;
  sourceId: string | null;
  title: string;
  savedSource: boolean;
  /** The Knowledge excerpt the citation points at; it keeps the quote when the imported item was removed. */
  excerptId?: string | null;
  /** With `id`, the saved citation's Statement and revision: its one destination is the saved evidence viewer. */
  statementId?: string | null;
  revision?: number | null;
  authority: KnowledgeAuthority | null;
  citation: Record<string, unknown>;
  sourceUrl: string | null;
}

export type KnowledgeFreshness = {
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  confirmedAt: string | null;
  refreshAfter: string | null;
  state: "scheduled" | "expired" | "unconfirmed" | "due" | "fresh";
};

export interface KnowledgeTakeaway {
  id: string;
  topicId: string;
  statement: string;
  videoConcept?: boolean;
  version?: string;
  outline?: ReadingLevels | null;
  bulletCitations?: Record<string, KnowledgeBulletCitation>;
  levelReview?: ReadingLevelReview | null;
  ownerConfirmed?: boolean;
  freshness?: KnowledgeFreshness;
  kind: string | null;
  lens: KnowledgeLens | null;
  authority: KnowledgeAuthority | null;
  entities: KnowledgeEntity[];
  evidence: KnowledgeScreenEvidence[];
  evidenceCount: number;
  independentlySupported: boolean;
  unconfirmed?: boolean;
  codeVerification?: { state: "verified" | "stale" | "removed"; sha: string; date: string };
}

export type KnowledgeBulletCitation = { kind: "evidence" | "statement"; href: string };

export const takeawaysPageSize = 30;

// A citation points at an excerpt (Knowledge evidence, or the reference excerpt of an imported Library item). A Library record
// exists only for imported items, so a saved source is a record the owner can open.
const sourcePresentation = (snapshot = false) => Prisma.sql`
  coalesce(nullif(r.title,''),nullif(x.meta->>'_title',''),nullif(ss.name,''),${snapshot ? Prisma.sql`e.snapshot->>'title'` : Prisma.sql`NULL`},'Saved source') AS title,
  coalesce(r.kind='reference' AND r.deleted_at IS NULL,false) AS "savedSource",x.id AS "excerptId",
  coalesce(r.source_url,r.payload->>'url',x.meta->>'_sourceUrl',x.meta->>'url') AS "sourceUrl"`;
const evidenceSourceJoins = Prisma.sql`
  LEFT JOIN studio.studio_records r ON r.location_id=e.location_id AND r.id=e.source_id
  LEFT JOIN studio.studio_knowledge_excerpts x ON x.location_id=e.location_id AND x.id=e.excerpt_id
  LEFT JOIN studio.studio_knowledge_subject_sources ss ON ss.location_id=x.location_id AND ss.id=x.source_id`;

/** The topics, ancestors included, whose branch holds an approved Statement of this category. The rail keeps the category for them. */
export async function listSubjectCategoryTopics(locationId: string, subjectId: string, category: string) {
  const access = await getStudioAccess(locationId);
  if (!access) return [];
  const rows = await studioDb.rows<{ id: string }>(Prisma.sql`
    WITH RECURSIVE homes AS (
      SELECT DISTINCT h.topic_id AS id FROM studio.studio_knowledge_statement_heads h
      CROSS JOIN (${knowledgeReader(access)}) reader
      WHERE h.location_id=${access.locationId} AND h.subject_id=${subjectId}::uuid AND h.status='approved' AND h.superseded_by IS NULL
        AND (reader."canReadPrivate" OR (${sharedStatement}))
        AND lower(coalesce(h.category, ${JSON.stringify(lensLabels)}::jsonb->>h.lens))=${category}
    ), up AS (
      SELECT t.id,t.parent_id FROM studio.studio_knowledge_topics t JOIN homes h ON h.id=t.id WHERE t.location_id=${access.locationId}
      UNION
      SELECT t.id,t.parent_id FROM studio.studio_knowledge_topics t JOIN up ON up.parent_id=t.id WHERE t.location_id=${access.locationId}
    ) SELECT id FROM up`);
  return rows.map(row => row.id);
}

export async function listSubjectTakeaways(locationId: string, subjectId: string, topicId: string, category: string | undefined, page: number, includeDescendants = true) {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const branch = Prisma.sql`
    WITH RECURSIVE branch AS (
      SELECT id FROM studio.studio_knowledge_topics
        WHERE location_id=${access.locationId} AND subject_id=${subjectId}::uuid AND id=${topicId}::uuid
      ${includeDescendants ? Prisma.sql`UNION ALL
        SELECT t.id FROM studio.studio_knowledge_topics t JOIN branch b ON b.id=t.parent_id
        WHERE t.location_id=${access.locationId} AND t.subject_id=${subjectId}::uuid` : Prisma.empty}
    ), approved AS (
      SELECT h.id,h.location_id,h.subject_id,h.source_id,h.topic_id,h.statement,h.version,reader."canReadPrivate",
        h.payload->>'origin'='owner_authored' AS "ownerConfirmed",h.payload->>'kind' AS kind,h.lens,h.authority,h.valid_from,h.levels,h.unconfirmed,h.freshness,
        coalesce(h.category, ${JSON.stringify(lensLabels)}::jsonb->>h.lens) AS category
      FROM studio.studio_knowledge_statement_heads h JOIN branch b ON b.id=h.topic_id
      CROSS JOIN (${knowledgeReader(access)}) reader
      WHERE h.location_id=${access.locationId} AND h.subject_id=${subjectId}::uuid
        AND h.status='approved' AND h.superseded_by IS NULL
        AND (reader."canReadPrivate" OR (${sharedStatement}))
    )`;
  const [categories, rows] = await Promise.all([
    studioDb.rows<{ label: string; key: string; count: number }>(Prisma.sql`${branch}
      SELECT min(category) AS label,lower(category) AS key,count(*)::int AS count
      FROM approved WHERE category IS NOT NULL GROUP BY lower(category) ORDER BY lower(category)`),
    studioDb.rows<KnowledgeTakeaway>(Prisma.sql`${branch}, page AS (
      SELECT * FROM approved
      ${category ? Prisma.sql`WHERE lower(category)=${category}` : Prisma.empty}
      ORDER BY valid_from DESC NULLS LAST,id LIMIT ${takeawaysPageSize + 1} OFFSET ${page * takeawaysPageSize}
    )
    SELECT i.id,i.topic_id AS "topicId",i.statement,i.version::text AS version,i.kind,i.lens,i.authority,i.unconfirmed,i."ownerConfirmed",
      i.levels AS outline,i.levels->>'format'='video_concept' AS "videoConcept",i.freshness,
      coalesce(entities.items,'[]') AS entities,coalesce(evidence.items,'[]') AS evidence,
      evidence.total AS "evidenceCount",coalesce(evidence.supported,false) AS "independentlySupported",
      evidence."codeVerification"
    FROM page i
    CROSS JOIN LATERAL (SELECT i."canReadPrivate") reader
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'kind',e.kind,'role',link.role) ORDER BY lower(e.name),e.id,link.role) AS items
      FROM studio.studio_knowledge_entity_links link
      JOIN studio.studio_knowledge_entities e ON e.location_id=link.location_id AND e.id=link.entity_id
      WHERE link.location_id=i.location_id AND link.insight_id=i.id
    ) entities ON true
    LEFT JOIN LATERAL (
      WITH ranked AS MATERIALIZED (
        SELECT e.evidence_id AS id,e.source_id AS "sourceId",e.statement_id AS "statementId",e.revision_no::int AS revision,
          (SELECT coalesce(jsonb_object_agg(key,value),'{}') FROM jsonb_each(e.payload)
            WHERE key IN ('quote','start_sec','source_url','unverified_by_code','evidence_role',
              'type','path','pathLine','conversationAt','speaker','role','basis'))
          || CASE WHEN x.meta#>>'{importEvidence,sourceType}'='repository_docs' OR EXISTS (
            SELECT 1 FROM studio.studio_knowledge_watches w WHERE w.location_id=e.location_id
              AND w.source_type='repository_docs' AND w.id::text=x.meta#>>'{knowledgeWatch,id}'
          ) THEN '{"unverified_by_code":true}'::jsonb ELSE '{}'::jsonb END AS citation,e.authority,${sourcePresentation(true)},
          row_number() OVER (ORDER BY e.evidence_id) AS position
        FROM studio.studio_knowledge_statement_evidence e
        ${savedEvidenceSources}
        WHERE (e.location_id,e.statement_id,e.revision_no)=(i.location_id,i.id,i.version)
          AND ${readableSavedEvidence(access, Prisma.sql`i.subject_id`)}
      )
      SELECT count(*)::int AS total,
        bool_or(authority IN ('official','internal') OR (authority='expert' AND "sourceId"<>i.source_id)) AS supported,
        jsonb_agg(to_jsonb(ranked)-'position' ORDER BY position) FILTER (WHERE position<=20) AS items,
        (SELECT jsonb_build_object('state',c.state,'sha',c.commit_sha,'date',c.committed_at)
         FROM studio.studio_knowledge_code_freshness c JOIN ranked visible ON visible.id=c.evidence_id
         WHERE (c.location_id,c.insight_id)=(i.location_id,i.id)
         ORDER BY (c.state='verified') DESC,c.committed_at DESC LIMIT 1) AS "codeVerification"
      FROM ranked
    ) evidence ON true
    ORDER BY i.valid_from DESC NULLS LAST,i.id`),
  ]);
  const takeaways = rows.slice(0, takeawaysPageSize).map(row => ({ ...row, outline: cleanReadingLevels(row.outline) }));
  const citations = await resolveStatementBulletCitations(access, subjectId, takeaways);
  for (const takeaway of takeaways) {
    const targets = citations.get(takeaway.id);
    takeaway.bulletCitations = targets;
    if (takeaway.outline) takeaway.outline.bullets = takeaway.outline.bullets.map(bullet =>
      typeof bullet === "string" ? bullet : { ...bullet, citations: bullet.citations.filter(id => targets?.[id]) });
    takeaway.statement = stripCitationTokens(takeaway.statement);
  }
  return { categories, takeaways, hasNext: rows.length > takeawaysPageSize };
}

/** Resolve the revision read above with the viewer's access check, independently of the Full text excerpt limit. */
async function resolveStatementBulletCitations(access: StudioAccess, subjectId: string, takeaways: KnowledgeTakeaway[]) {
  const refs = takeaways.flatMap(({ id, version, statement, outline }) => {
    const revision = Number(version);
    if (!outline || !Number.isSafeInteger(revision) || revision < 1) return [];
    const ids = new Set(outline.bullets.flatMap(bullet => typeof bullet === "string" ? [] : bullet.citations));
    if (!ids.size) return [];
    // Imported levels can preserve explicit [t:...] markers from the legacy full text.
    const legacy = new Set(parseBriefCitations(statement).flatMap(part => "id" in part ? [part.id] : []));
    return [...ids].map(evidenceId => ({ statementId: id, revision, evidenceId, legacyStatement: legacy.has(evidenceId) }));
  });
  const targets = new Map<string, Record<string, KnowledgeBulletCitation>>();
  if (!refs.length) return targets;
  const { locationId } = access;
  const rows = await studioDb.rows<{ statementId: string; revision: number; evidenceId: string; kind: KnowledgeBulletCitation["kind"] | null }>(Prisma.sql`
    SELECT ref."statementId",ref.revision,ref."evidenceId",
      CASE
        WHEN ${savedEvidenceStatus(access, Prisma.sql`ref."statementId"`, Prisma.sql`ref.revision`, Prisma.sql`ref."evidenceId"`)}
          IN ('ok','erased') AND (e.evidence_id IS NULL OR (${savedEvidenceInScope(Prisma.sql`${subjectId}::uuid`)})) THEN 'evidence'
        WHEN ref."legacyStatement" AND e.evidence_id IS NULL AND EXISTS (
          SELECT FROM studio.studio_knowledge_statement_heads h
          WHERE (h.location_id,h.subject_id,h.id)=(${locationId},${subjectId}::uuid,ref."evidenceId")
            AND h.status IN ('approved','superseded')
            AND (reader."canReadPrivate" OR (${sharedStatement}))
        ) THEN 'statement'
      END AS kind
    FROM jsonb_to_recordset(${JSON.stringify(refs)}::jsonb) AS ref("statementId" uuid,revision bigint,"evidenceId" uuid,"legacyStatement" boolean)
    CROSS JOIN (${knowledgeReader(access)}) reader
    LEFT JOIN studio.studio_knowledge_statement_evidence e
      ON (e.location_id,e.statement_id,e.revision_no,e.evidence_id)=(${locationId},ref."statementId",ref.revision,ref."evidenceId")
    ${savedEvidenceSources}`);
  for (const { statementId, revision, evidenceId, kind } of rows) {
    if (!kind) continue;
    const byId = targets.get(statementId) ?? {};
    byId[evidenceId] = {
      kind,
      href: kind === "evidence" ? evidenceHref(statementId, revision, evidenceId) : `/studio/knowledge/${evidenceId}#citations`,
    };
    targets.set(statementId, byId);
  }
  return targets;
}

interface InsightVersion {
  id: string;
  topicId: string | null;
  statement: string;
  status: KnowledgeInsightStatus;
  version: number;
}

type UpdateWatch = Pick<KnowledgeWatch, "id" | "subject_id" | "enabled" | "trust_auto_apply">;

export interface KnowledgeUpdateEvidence extends KnowledgeScreenEvidence {
  watch: UpdateWatch | null;
}

export interface KnowledgeUpdateCard {
  update: KnowledgeUpdate;
  evidence: KnowledgeUpdateEvidence[];
  target: InsightVersion | null;
  added: InsightVersion | null;
  before: string | null;
  after: string | null;
}

export const updatesPageSize = 25;

/** Title, link and saved state of sources that are cited by ID. A source can be a Library record, an excerpt or a subject source. */
export async function readSourcePresentations(locationId: string, sourceIds: readonly string[]) {
  if (!sourceIds.length) return new Map<string, Pick<KnowledgeScreenEvidence, "title" | "savedSource" | "sourceUrl">>();
  const rows = await studioDb.rows<Pick<KnowledgeScreenEvidence, "sourceId" | "title" | "savedSource" | "sourceUrl">>(Prisma.sql`
    SELECT ids.id AS "sourceId",${sourcePresentation()} FROM unnest(${[...sourceIds]}::uuid[]) ids(id)
    LEFT JOIN studio.studio_records r ON r.location_id=${locationId} AND r.id=ids.id
    LEFT JOIN studio.studio_knowledge_excerpts x ON x.location_id=${locationId} AND x.id=ids.id
    LEFT JOIN studio.studio_knowledge_subject_sources ss ON ss.location_id=${locationId} AND ss.id=coalesce(x.source_id,ids.id)
    WHERE r.id IS NOT NULL OR x.id IS NOT NULL OR ss.id IS NOT NULL`);
  return new Map(rows.flatMap(row => row.sourceId ? [[row.sourceId, row] as const] : []));
}

export async function listKnowledgeUpdateCards(locationId: string, filters: KnowledgeUpdateFilters) {
  const updates = await listUpdates(locationId, { ...filters, limit: updatesPageSize + 1 });
  if (!updates) return null;
  return {
    items: await readUpdateCards(locationId, updates.slice(0, updatesPageSize)),
    hasNext: updates.length > updatesPageSize,
  };
}

async function readUpdateCards(locationId: string, updates: readonly KnowledgeUpdate[]): Promise<KnowledgeUpdateCard[]> {
  if (!updates.length) return [];
  const insightIds = [...new Set(updates.flatMap(update => [update.target_insight_id, update.decision?.newInsightId].filter(id => id != null)))];
  const evidenceIds = [...new Set(updates.flatMap(update => update.evidence_refs.flatMap(ref => "evidenceId" in ref ? [ref.evidenceId] : [])))];
  const sourceIds = [...new Set(updates.flatMap(update => update.evidence_refs.flatMap(ref => "sourceId" in ref ? [ref.sourceId] : [])))];
  const updateIds = updates.map(({ id }) => id);
  const watchIds = [...new Set(updates.flatMap(update => update.evidence_refs.flatMap(ref => ref.watchId ? [ref.watchId] : [])))];
  const [insights, saved, sources, snapshots, watches] = await Promise.all([
    insightIds.length ? studioDb.rows<InsightVersion>(Prisma.sql`
      SELECT id,topic_id AS "topicId",statement,status,version::int AS version FROM studio.studio_knowledge_statement_heads
      WHERE location_id=${locationId} AND id=ANY(${insightIds}::uuid[])`) : [],
    evidenceIds.length ? studioDb.rows<KnowledgeScreenEvidence>(Prisma.sql`
      SELECT e.id,e.source_id AS "sourceId",e.payload AS citation,e.authority,${sourcePresentation()}
      FROM studio.studio_knowledge_evidence e
      ${evidenceSourceJoins}
      WHERE e.location_id=${locationId} AND e.id=ANY(${evidenceIds}::uuid[])`) : [],
    sourceIds.length ? studioDb.rows<Pick<KnowledgeScreenEvidence, "sourceId" | "title" | "savedSource" | "sourceUrl">>(Prisma.sql`
      SELECT ids.id AS "sourceId",${sourcePresentation()} FROM unnest(${sourceIds}::uuid[]) ids(id)
      LEFT JOIN studio.studio_records r ON r.location_id=${locationId} AND r.id=ids.id
      LEFT JOIN studio.studio_knowledge_excerpts x ON x.location_id=${locationId} AND x.id=ids.id
      LEFT JOIN studio.studio_knowledge_subject_sources ss ON ss.location_id=${locationId} AND ss.id=coalesce(x.source_id,ids.id)
      WHERE r.id IS NOT NULL OR x.id IS NOT NULL OR ss.id IS NOT NULL`) : [],
    updates.some(update => update.decision) && insightIds.length ? studioDb.rows<{ updateId: string; insightId: string; statement: string }>(Prisma.sql`
      SELECT payload->>'update_id' AS "updateId",insight_id AS "insightId",payload->>'new_statement' AS statement
      FROM studio.studio_knowledge_reviews
      WHERE location_id=${locationId} AND insight_id=ANY(${insightIds}::uuid[])
        AND payload->>'update_id'=ANY(${updateIds}::text[]) AND payload->>'action'<>'undo'`) : [],
    watchIds.length ? studioDb.rows<UpdateWatch>(Prisma.sql`
      SELECT id,subject_id,enabled,trust_auto_apply FROM studio.studio_knowledge_watches
      WHERE location_id=${locationId} AND id=ANY(${watchIds}::uuid[])`) : [],
  ]);
  const watchById = new Map(watches.map(watch => [watch.id, watch]));
  const insightById = new Map(insights.map(item => [item.id, item]));
  const savedById = new Map(saved.map(item => [item.id, item]));
  const sourceById = new Map(sources.map(item => [item.sourceId, item]));
  const snapshot = new Map(snapshots.map(item => [`${item.updateId}:${item.insightId}`, item.statement]));
  return updates.map(update => {
    const target = insightById.get(update.target_insight_id ?? "") ?? null;
    const added = insightById.get(update.decision?.newInsightId ?? "") ?? null;
    const before = snapshot.get(`${update.id}:${update.target_insight_id}`) ?? update.pilot_change?.before?.text ?? target?.statement ?? null;
    const after = snapshot.get(`${update.id}:${update.decision?.newInsightId}`)
      ?? update.decision?.edits.statement ?? update.proposed_statement ?? added?.statement ?? null;
    const evidence = update.evidence_refs.flatMap(ref => {
      const match = ref.watchId ? watchById.get(ref.watchId) : undefined;
      const watch = match?.subject_id === update.subject_id ? match : null;
      if ("evidenceId" in ref) {
        const entry = savedById.get(ref.evidenceId);
        return entry ? [{ ...entry, authority: ref.authority, watch }] : [];
      }
      const source = sourceById.get(ref.sourceId);
      return source ? [{ ...source, id: null, authority: ref.authority, citation: ref.citation, watch }] : [];
    });
    return { update, evidence, target, added, before, after };
  });
}
