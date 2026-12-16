import "server-only";

import { auth } from "@clerk/nextjs/server";
import { getStudioAccess, type StudioAccess } from "./access";
import { Prisma } from "@prisma/client";
import { isKnowledgeId, maySubmitKnowledgeReview, type KnowledgeReviewAction, type KnowledgeStatus } from "./knowledge-policy";
import { currentKnowledgeFact, knowledgeReader, readableSavedEvidence, resolvedCurrentEvidence, revisionReadingText, savedEvidenceSources, sharedStatement } from "./knowledge-reader-sql";
import { stripCitationTokens } from "./knowledge-reading-levels-policy";
import { studioDb } from "./studio-db";

type KnowledgePayload = Record<string, unknown>;

export type KnowledgeInsightStatus = "pending" | "approved" | "rejected" | "superseded";

export interface KnowledgeInsightSummary {
  id: string;
  source_id: string | null;
  topic_id: string | null;
  status: KnowledgeInsightStatus;
  statement: string;
  kind: string | null;
  suggested_topic: string | null;
}

export interface KnowledgeInsight extends Omit<KnowledgeInsightSummary, "kind" | "suggested_topic"> {
  version: number;
  payload: KnowledgePayload;
}

export interface KnowledgeReviewResult {
  locationId: string;
  insightId: string;
  reviewId: string;
  previousStatus: "pending" | "approved" | "rejected";
  status: "pending" | "approved" | "rejected";
  version: number;
  at: string;
}

export interface KnowledgeSource {
  id: string;
  total_units: number;
  covered_units: number;
  payload: KnowledgePayload;
}

export interface KnowledgeTopic { id: string; payload: KnowledgePayload; }
export interface KnowledgeEvidence { id: string; source_id: string | null; payload: KnowledgePayload; record_kind: string | null; }
export interface KnowledgeReview { id: string; payload: KnowledgePayload; }
export interface KnowledgeSourceUnit { id: string; transcription_id: string; unit_index: number; payload: KnowledgePayload; }
export interface KnowledgeLibraryRecord { id: string; kind: string; title: string; }

/** A search result and its authorized citation page share one database snapshot. */
export async function getCurrentStudioKnowledgeInsight(locationId: string, id: string, revision: number, evidencePage: number) {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(id) || !Number.isSafeInteger(revision) || revision < 1) return null;
  const pageSize = 50;
  const result = await studioDb.one<{
    statement: string;
    videoConcept: boolean;
    headline: string | null;
    bullets: string[];
    evidence: { id: string; quote: string }[];
  }>(Prisma.sql`
    SELECT h.statement,rev.levels->>'format'='video_concept' AS "videoConcept",reading.headline,reading.bullets,ARRAY(
      SELECT jsonb_build_object('id',e.evidence_id,'quote',saved.citation->>'quote')
      ${resolvedCurrentEvidence(access)}
      ORDER BY e.evidence_id LIMIT ${pageSize + 1} OFFSET ${evidencePage * pageSize}
    ) AS evidence
    FROM (${currentKnowledgeFact(access, id, revision)}) h
    JOIN studio.studio_knowledge_statement_revisions rev
      ON (rev.location_id,rev.statement_id,rev.revision_no)=(h.location_id,h.id,h.version)
    ${revisionReadingText}`);
  if (!result) return null;
  return {
    videoConcept: result.videoConcept,
    statement: result.videoConcept ? result.statement : stripCitationTokens(result.statement),
    headline: result.videoConcept ? result.headline : result.headline && stripCitationTokens(result.headline),
    bullets: result.videoConcept ? result.bullets : result.bullets.map(stripCitationTokens),
    evidence: result.evidence.slice(0, pageSize),
    hasMoreEvidence: result.evidence.length > pageSize,
  };
}

/** Only expose the source address when the list and detail reader can open it. */
function knowledgeSourceId(access: StudioAccess) {
  return Prisma.sql`CASE WHEN reader."canReadPrivate" OR (
        coalesce(src.payload->>'visibility','') NOT IN ('private','restricted')
        AND coalesce(record.payload->>'visibility','') NOT IN ('private','restricted')
        AND NOT EXISTS (
          SELECT FROM studio.studio_knowledge_excerpts x
          JOIN studio.studio_knowledge_subject_sources ss ON (ss.location_id,ss.id)=(x.location_id,x.source_id)
          LEFT JOIN studio.studio_records linked ON (linked.location_id,linked.id)=(ss.location_id,ss.library_record_id)
          WHERE (x.location_id,x.id)=(h.location_id,h.source_id)
            AND (x.meta->>'visibility' IN ('private','restricted') OR ss.visibility='restricted'
              OR linked.payload->>'visibility' IN ('private','restricted')
              OR (x.subject_id IS NOT NULL AND x.subject_id IS DISTINCT FROM h.subject_id)
              OR (ss.subject_id IS NOT NULL AND ss.subject_id IS DISTINCT FROM h.subject_id))
        )
        AND NOT EXISTS (
          SELECT FROM studio.studio_knowledge_removed_library removed
          WHERE (removed.location_id,removed.record_id)=(h.location_id,h.source_id) AND removed.restricted
        )
        AND NOT EXISTS (
          SELECT FROM studio.studio_knowledge_statement_evidence e
          ${savedEvidenceSources}
          WHERE (e.location_id,e.statement_id,e.revision_no)=(h.location_id,h.id,h.version)
            AND h.source_id IN (e.source_id,e.excerpt_id,ss.id,ss.library_record_id)
            AND (${readableSavedEvidence(access, Prisma.sql`h.subject_id`)}) IS NOT TRUE
        )
      ) THEN h.source_id END`;
}

const knowledgeSourceJoins = Prisma.sql`
  LEFT JOIN studio.studio_knowledge_sources src ON (src.location_id,src.id)=(h.location_id,h.source_id)
  LEFT JOIN studio.studio_records record ON (record.location_id,record.id)=(h.location_id,h.source_id)`;

/** Both apps resolve their own authority before any Studio query. */
export async function listStudioKnowledge(locationId: string, status: KnowledgeStatus, topicId: string | null, page: number) {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const rows = await studioDb.rows<KnowledgeInsightSummary & { source_name: string | null; topic_name: string | null }>(Prisma.sql`
    SELECT h.id,permitted.source_id,h.topic_id,h.status,h.statement,
      topic.payload->>'name' AS topic_name,
      CASE WHEN permitted.source_id IS NOT NULL THEN
        coalesce(record.title,src.payload->>'title',nullif(excerpt.meta->>'_title',''),binding.name)
      END AS source_name,
      h.payload->>'kind' AS kind,
      CASE WHEN reader."canReadPrivate" THEN h.payload->>'suggested_topic' END AS suggested_topic
    FROM studio.studio_knowledge_statement_heads h
    CROSS JOIN (${knowledgeReader(access)}) reader
    ${knowledgeSourceJoins}
    LEFT JOIN studio.studio_knowledge_topics topic ON (topic.location_id,topic.id)=(h.location_id,h.topic_id)
    LEFT JOIN studio.studio_knowledge_excerpts excerpt ON (excerpt.location_id,excerpt.id)=(h.location_id,h.source_id)
    LEFT JOIN studio.studio_knowledge_subject_sources binding ON (binding.location_id,binding.id)=(excerpt.location_id,excerpt.source_id)
    CROSS JOIN LATERAL (SELECT ${knowledgeSourceId(access)} AS source_id) permitted
    WHERE h.location_id=${access.locationId}
      AND (reader."canReadPrivate" OR h.status IN ('approved','superseded') AND (${sharedStatement}))
      ${status === "all" ? Prisma.empty : Prisma.sql`AND h.status=${status}`}
      ${topicId ? Prisma.sql`AND h.topic_id=${topicId}::uuid` : Prisma.empty}
    ORDER BY h.id LIMIT 51 OFFSET ${page * 50}`);
  const insights = rows.slice(0, 50);
  const topicNames = new Map(insights.flatMap(row => row.topic_id && row.topic_name ? [[row.topic_id, row.topic_name] as const] : []));
  return { access, insights, topicNames, hasNext: rows.length > 50, page, status, topicId };
}

/** A page of exact evidence, imported review events, and source units. */
export async function getStudioKnowledgeInsight(locationId: string, insightId: string, pages: { evidence: number; reviews: number; units: number }) {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(insightId)) return null;
  const location = access.locationId;
  const reader = knowledgeReader(access);
  const insight = await studioDb.one<KnowledgeInsight & { subject_id: string | null }>(Prisma.sql`
    SELECT h.id,h.subject_id,h.topic_id,h.status,h.statement,h.version::int AS version,
      CASE WHEN reader."canReadPrivate" THEN h.payload ELSE jsonb_strip_nulls(jsonb_build_object(
        'kind',h.payload->'kind','suggested_topic',h.payload->'suggested_topic','origin',h.payload->'origin'
      )) END AS payload,
      ${knowledgeSourceId(access)} AS source_id
    FROM studio.studio_knowledge_statement_heads h
    CROSS JOIN (${reader}) reader
    ${knowledgeSourceJoins}
    WHERE (h.location_id,h.id)=(${location},${insightId}::uuid)
      AND (reader."canReadPrivate" OR h.status IN ('approved','superseded') AND (${sharedStatement}))`);
  if (!insight) return null;
  insight.statement = stripCitationTokens(insight.statement);
  // One page of each list: 51 rows tell whether there is a next page.
  const [source, topic, record, evidenceRows, reviewRows, unitRows, selectedInDrafts] = await Promise.all([
    studioDb.one<KnowledgeSource>(Prisma.sql`
      select id, total_units, covered_units, payload from studio.studio_knowledge_sources where location_id = ${location} and id = ${insight.source_id}::uuid`),
    insight.topic_id ? studioDb.one<KnowledgeTopic>(Prisma.sql`
      select id, payload from studio.studio_knowledge_topics where location_id = ${location} and id = ${insight.topic_id}::uuid`) : Promise.resolve(null),
    studioDb.one<KnowledgeLibraryRecord>(Prisma.sql`
      select id, kind, title from studio.studio_records where location_id = ${location} and id = ${insight.source_id}::uuid and deleted_at is null`),
    studioDb.rows<KnowledgeEvidence>(Prisma.sql`
      SELECT e.evidence_id AS id,e.source_id,e.payload,r.kind AS record_kind
      FROM studio.studio_knowledge_statement_evidence e
      CROSS JOIN (${reader}) reader
      ${savedEvidenceSources}
      WHERE (e.location_id,e.statement_id,e.revision_no)=(${location},${insight.id}::uuid,${insight.version})
        AND ${readableSavedEvidence(access, Prisma.sql`${insight.subject_id}::uuid`)}
      ORDER BY e.evidence_id LIMIT 51 OFFSET ${pages.evidence * 50}`),
    // Imported review history can include drafts and receipt data. Members see published events.
    studioDb.rows<KnowledgeReview>(Prisma.sql`
      SELECT review.id,CASE WHEN reader."canReadPrivate" THEN review.payload ELSE
        (SELECT coalesce(jsonb_object_agg(key,value),'{}') FROM jsonb_each(review.payload)
         WHERE key IN ('action','previous_status','new_status','at','actor_app','actor_clerk_user_id'))
        END AS payload
      FROM studio.studio_knowledge_reviews review
      CROSS JOIN (${reader}) reader
      WHERE (review.location_id,review.insight_id)=(${location},${insight.id}::uuid)
        AND (reader."canReadPrivate" OR (review.payload->>'previous_status' IN ('approved','superseded')
          AND review.payload->>'new_status' IN ('approved','superseded')))
      ORDER BY review.payload->>'at',review.id LIMIT 51 OFFSET ${pages.reviews * 50}`),
    studioDb.rows<KnowledgeSourceUnit>(Prisma.sql`
      SELECT u.id,u.transcription_id,u.unit_index,u.payload FROM studio.studio_knowledge_source_units u
      CROSS JOIN (${reader}) reader
      WHERE (u.location_id,u.source_id)=(${location},${insight.source_id}::uuid)
        AND (reader."canReadPrivate" OR coalesce(u.payload->>'visibility','') NOT IN ('private','restricted'))
      ORDER BY u.unit_index,u.id LIMIT 51 OFFSET ${pages.units * 50}`),
    studioDb.rows<{ id: string; title: string; cited: boolean; turn_id: string; proposal_index: number | null }>(Prisma.sql`
      select drafts.id,drafts.title,drafts.turn_id,drafts.proposal_index,drafts.proposal_index is not null as cited from (
        select distinct on (r.id) r.id,r.title,t.created_at,t.id as turn_id,citation.proposal_index
        from studio.studio_agent_turns t
        join studio.studio_records r on r.location_id=t.location_id and r.id=t.record_id and r.kind='content' and not r.archived and r.deleted_at is null
        left join lateral (
          select (p.ordinality-1)::integer as proposal_index
          from jsonb_array_elements(t.result->'proposals') with ordinality p(proposal, ordinality)
          cross join lateral jsonb_array_elements_text(p.proposal->'evidenceIds') ids(id)
          join studio.studio_knowledge_evidence e on e.location_id=t.location_id and ids.id='f:'||e.id::text
          where e.insight_id=${insight.id}::uuid
          order by p.ordinality limit 1
        ) citation on true
        where t.location_id=${location} and t.actor_app=${access.app} and t.created_by_clerk_user_id=${access.userId}
          and t.status='done' and jsonb_array_length(t.evidence_choice)>0
          and exists(select 1 from jsonb_array_elements(t.evidence_choice) item
            join studio.studio_knowledge_evidence e on e.location_id=t.location_id and e.id::text=item->>'evidenceId'
            where e.insight_id=${insight.id}::uuid)
        order by r.id,(citation.proposal_index is not null) desc,t.created_at desc,t.id
      ) drafts order by drafts.created_at desc,drafts.id limit 15`),
  ]);
  // Verified frame links for the rows on this page only (at most 51 + 51 ids).
  const frameLinks = async (refKind: "evidence" | "unit", ids: string[]) => ids.length ? studioDb.rows<{ ref_id: string }>(Prisma.sql`
    select ref_id from studio.studio_knowledge_media_links
    where location_id = ${location} and ref_kind = ${refKind} and status = 'verified' and ref_id = any(${ids}::uuid[])`) : [];
  const [evidenceFrames, unitFrames] = await Promise.all([frameLinks("evidence", evidenceRows.slice(0, 50).map(row => row.id)), frameLinks("unit", unitRows.slice(0, 50).map(row => row.id))]);
  return {
    access, insight, source, topic, record, selectedInDrafts,
    verifiedFrames: { evidence: new Set(evidenceFrames.map(row => row.ref_id)), unit: new Set(unitFrames.map(row => row.ref_id)) },
    evidence: evidenceRows.slice(0, 50), hasMoreEvidence: evidenceRows.length > 50,
    reviews: reviewRows.slice(0, 50), hasMoreReviews: reviewRows.length > 50,
    units: unitRows.slice(0, 50), hasMoreUnits: unitRows.length > 50, pages,
  };
}

/** Resolve current host authority and actor immediately before the audited RPC. */
export async function reviewStudioKnowledgeInsight(
  locationId: string,
  insightId: string,
  expectedVersion: number,
  action: KnowledgeReviewAction,
  reason: string,
): Promise<KnowledgeReviewResult> {
  const access = await getStudioAccess(locationId);
  const isImpersonating = Boolean((await auth()).actor);
  if (!maySubmitKnowledgeReview({ hasLocationAccess: Boolean(access), isImpersonating }) || !access) {
    throw new Error("Knowledge review access is unavailable.");
  }
  if (!isKnowledgeId(insightId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw new Error("Invalid knowledge review request.");
  }
  return studioDb.call<KnowledgeReviewResult>("studio_review_knowledge_insight", {
    p_location_id: access.locationId,
    p_insight_id: insightId,
    p_action: action,
    p_expected_version: expectedVersion,
    p_actor_app: access.app,
    p_clerk_user_id: access.userId,
    p_reason: reason || null,
  });
}
