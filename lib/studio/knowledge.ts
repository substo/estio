import "server-only";

import { auth } from "@clerk/nextjs/server";
import { getStudioAccess } from "./access";
import { Prisma } from "@prisma/client";
import { isKnowledgeId, knowledgeListQuery, maySubmitKnowledgeReview, type KnowledgeReviewAction, type KnowledgeStatus } from "./knowledge-policy";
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

async function labelsForPage(locationId: string, rows: KnowledgeInsightSummary[]) {
  const sourceIds = [...new Set(rows.flatMap((row) => row.source_id ?? []))];
  const topicIds = [...new Set(rows.map((row) => row.topic_id).filter((id): id is string => Boolean(id)))];
  const [sources, topics] = await Promise.all([
    sourceIds.length ? studioDb.rows<{ id: string; title: string | null }>(Prisma.sql`
      select id, payload->>'title' as title from studio.studio_knowledge_sources where location_id = ${locationId} and id = any(${sourceIds}::uuid[])
      union all
      select x.id, coalesce(nullif(x.meta->>'_title',''), s.name) as title from studio.studio_knowledge_excerpts x
      join studio.studio_knowledge_subject_sources s on s.location_id = x.location_id and s.id = x.source_id
      where x.location_id = ${locationId} and x.id = any(${sourceIds}::uuid[])`) : Promise.resolve([]),
    topicIds.length ? studioDb.rows<{ id: string; name: string | null }>(Prisma.sql`
      select id, payload->>'name' as name from studio.studio_knowledge_topics where location_id = ${locationId} and id = any(${topicIds}::uuid[])`) : Promise.resolve([]),
  ]);
  return {
    sourceNames: new Map(sources.map((source) => [source.id, source.title || source.id])),
    topicNames: new Map(topics.map((topic) => [topic.id, topic.name || topic.id])),
  };
}

/** Both apps resolve their own authority before any Studio query. */
export async function listStudioKnowledge(locationId: string, status: KnowledgeStatus, topicId: string | null, page: number) {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const rows = await studioDb.rows<KnowledgeInsightSummary>(knowledgeListQuery(access.locationId, status, topicId, page));
  const insights = rows.slice(0, 50);
  const labels = await labelsForPage(access.locationId, insights);
  return { access, insights, ...labels, hasNext: rows.length > 50, page, status, topicId };
}

/** A page of exact evidence, imported review events, and source units. */
export async function getStudioKnowledgeInsight(locationId: string, insightId: string, pages: { evidence: number; reviews: number; units: number }) {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(insightId)) return null;
  const location = access.locationId;
  const insight = await studioDb.one<KnowledgeInsight>(Prisma.sql`
    select id, source_id, topic_id, status, statement, version::int AS version, payload from studio.studio_knowledge_statement_heads
    where location_id = ${location} and id = ${insightId}::uuid`);
  if (!insight) return null;
  // One page of each list: 51 rows tell whether there is a next page.
  const [source, topic, record, evidenceRows, reviewRows, unitRows, selectedInDrafts] = await Promise.all([
    studioDb.one<KnowledgeSource>(Prisma.sql`
      select id, total_units, covered_units, payload from studio.studio_knowledge_sources where location_id = ${location} and id = ${insight.source_id}::uuid`),
    insight.topic_id ? studioDb.one<KnowledgeTopic>(Prisma.sql`
      select id, payload from studio.studio_knowledge_topics where location_id = ${location} and id = ${insight.topic_id}::uuid`) : Promise.resolve(null),
    studioDb.one<KnowledgeLibraryRecord>(Prisma.sql`
      select id, kind, title from studio.studio_records where location_id = ${location} and id = ${insight.source_id}::uuid`),
    studioDb.rows<KnowledgeEvidence>(Prisma.sql`
      select e.evidence_id AS id, e.source_id, e.payload, r.kind as record_kind from studio.studio_knowledge_statement_evidence e
      left join studio.studio_records r on r.location_id=e.location_id and r.id=e.source_id
      where e.location_id = ${location} and e.statement_id = ${insight.id}::uuid AND e.revision_no=${insight.version}
      order by e.evidence_id asc limit 51 offset ${pages.evidence * 50}`),
    // Imported review IDs are random UUIDs; event time orders the history.
    studioDb.rows<KnowledgeReview>(Prisma.sql`
      select id, payload from studio.studio_knowledge_reviews where location_id = ${location} and insight_id = ${insight.id}::uuid
      order by payload->>'at' asc, id asc limit 51 offset ${pages.reviews * 50}`),
    studioDb.rows<KnowledgeSourceUnit>(Prisma.sql`
      select id, transcription_id, unit_index, payload from studio.studio_knowledge_source_units where location_id = ${location} and source_id = ${insight.source_id}::uuid
      order by unit_index asc, id asc limit 51 offset ${pages.units * 50}`),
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
  const [evidenceFrames, unitFrames] = await Promise.all([frameLinks("evidence", evidenceRows.map(row => row.id)), frameLinks("unit", unitRows.map(row => row.id))]);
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
