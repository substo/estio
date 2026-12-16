import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { knowledgeReader } from "./knowledge-reader-sql";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import type { KnowledgeAuthority } from "./knowledge-base-policy";
import { describeEvidencePosition, evidenceHref } from "./knowledge-evidence-policy";
import { cleanPreparedReadingLevels, cleanReadingLevels } from "./knowledge-reading-levels-policy";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";
import {
  parseV2Outcome, v2ReviewAction, V2_RECENT_DAYS, V2_RECENT_LIMIT,
  type V2Change, type V2Kind, type V2LatestChange, type V2Outcome, type V2PendingReason, type V2Quote,
} from "./knowledge-v2-review-policy";
import type { ReviewEntry } from "./knowledge-update-review-policy";
import { v2Reviewable, v2ReviewVisible } from "./knowledge-v2-review-filter";

type ChangeRow = {
  canResolveConflict?: boolean; actorName?: string | null; mine?: boolean; localPaste?: boolean; localProject?: boolean;
  id: string; receiptId: string; kind: V2Kind; status: "pending" | "applied" | "dismissed"; mode: string; conflict: boolean;
  why: string | null; pendingReason: string | null; createdAt: string; decidedAt: string | null; undoneBy: string | null; receipt: unknown;
};

const rowSelect = Prisma.sql`
  c.id,c.idempotency_key AS "receiptId",c.kind,c.status,c.mode,c.conflict,c.reason AS why,c.result->>'reason' AS "pendingReason",
  c.created_at AS "createdAt",c.decided_at AS "decidedAt",c.undone_by_change_id AS "undoneBy",c.receipt`;

const reasonOf = (row: Pick<ChangeRow, "status" | "conflict" | "pendingReason">): V2PendingReason | null =>
  row.status !== "pending" ? null : row.conflict || row.pendingReason === "conflict" ? "conflict" : "ask_first";

async function readV2ReviewEntries(locationId: string, subjectId: string, mode: "pending" | "recent", limit: number, decidedId?: string) {
  const access = await getStudioAccess(locationId);
  if (!access) return [];
  const rows = await studioDb.rows<Pick<ChangeRow, "receiptId" | "kind" | "status" | "conflict" | "pendingReason"> & { target: string | null }>(Prisma.sql`
    SELECT c.idempotency_key AS "receiptId",c.kind,c.status,c.conflict,c.result->>'reason' AS "pendingReason",
      c.receipt#>>'{input,targetIds,0}' AS target
    FROM studio.studio_knowledge_changes c
    WHERE ${v2Reviewable(locationId, subjectId)}
      AND ${mode === "pending"
        ? Prisma.sql`(c.status='pending' OR c.idempotency_key=${decidedId ?? null})`
        : Prisma.sql`c.status IN ('applied','dismissed') AND coalesce(c.decided_at,c.created_at)>now()-${`${V2_RECENT_DAYS} days`}::interval`}
      AND ${v2ReviewVisible(access)}
    ORDER BY ${mode === "pending" ? Prisma.sql`c.created_at,c.id` : Prisma.sql`coalesce(c.decided_at,c.created_at) DESC,c.id`}
    ${mode === "recent" ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}`);
  return rows.map(row => ({ id: row.receiptId, subjectId, targetInsightId: row.target, action: v2ReviewAction(row.kind, reasonOf(row)), v2: true }));
}

/** Pending metadata in queue order. A completed decision can supply an exact anchor for finding its successor. */
export function listV2ReviewEntries(locationId: string, subjectId: string, mode: "pending" | "recent", decidedId?: string): Promise<ReviewEntry[]> {
  return readV2ReviewEntries(locationId, subjectId, mode, V2_RECENT_LIMIT, decidedId);
}

export async function hasV2RecentChanges(locationId: string, subjectId: string): Promise<boolean> {
  return (await readV2ReviewEntries(locationId, subjectId, "recent", 1)).length > 0;
}

const authorities: readonly string[] = ["official", "internal", "expert", "community", "unverified"];
const asAuthority = (value: unknown): KnowledgeAuthority | null =>
  typeof value === "string" && authorities.includes(value) ? value as KnowledgeAuthority : null;

const VIDEO_CONCEPT_CITATION_LIMIT = (1 + 8 + 5) * 8;

type Receipt = {
  videoConcept?: unknown;
  input?: { operation?: string; text?: string; targetIds?: string[]; targetTopicId?: string; baseVersions?: Record<string, number>; levels?: unknown; effectiveDate?: string; effectiveUntil?: string };
  edit?: { text?: string };
  evidence?: Array<{ authority?: string; title?: string; origin?: string; citation?: Record<string, unknown> & { quote?: string; ordinal?: number } }>;
};
const asReceipt = (value: unknown): Receipt => value && typeof value === "object" ? value as Receipt : {};

function pastePosition(ordinal: unknown) {
  return typeof ordinal === "number" ? `Pasted text, section ${ordinal + 1}` : "Pasted text";
}

/** The cited quotes of one saved revision, read from its sealed evidence rows and exact anchors. */
async function revisionQuotes(access: NonNullable<Awaited<ReturnType<typeof getStudioAccess>>>, statementId: string, revision: number, limit = 20): Promise<V2Quote[]> {
  const rows = await studioDb.rows<{ id: string; saved: import("./knowledge-evidence-policy").SavedEvidence & { status: string } }>(Prisma.sql`
    SELECT e.evidence_id AS id,studio.studio_knowledge_resolve_evidence(${access.locationId},${access.app},${access.userId},e.statement_id,e.revision_no,e.evidence_id) AS saved
    FROM studio.studio_knowledge_statement_evidence e
    WHERE (e.location_id,e.statement_id,e.revision_no)=(${access.locationId},${statementId}::uuid,${revision})
    ORDER BY e.captured_at NULLS FIRST,e.evidence_id LIMIT ${limit}`);
  return rows.flatMap(({ id, saved }) => saved.status === "ok" ? [{
    id, quote: saved.quote, title: saved.source.name || "Saved source", authority: asAuthority(saved.authority),
    anchored: saved.positionStatus === "verified_native" || saved.positionStatus === "verified_text",
    href: evidenceHref(statementId, revision, id),
    position: typeof saved.position.ordinal === "number" ? pastePosition(saved.position.ordinal)
      : typeof saved.position.sourceVersion === "string" ? describeEvidencePosition(saved) ?? "Saved quote"
        : saved.positionStatus === "verified_text" || saved.positionStatus === "verified_native" ? "Exact saved position" : "Saved quote",
  }] : []);
}

type Head = { id: string; statement: string; version: number; topicId: string; status: string; headline: string | null };

/** Keep a receipt's address immutable and resolve it only when presenting it in its subject. */
async function reviewTopic(locationId: string, subjectId: string, topicId: string) {
  if (topicId === subjectId || !isKnowledgeId(topicId)) return { topicId: subjectId, topicName: null };
  return await studioDb.one<{ topicId: string; topicName: string | null }>(Prisma.sql`
    SELECT t.id AS "topicId",CASE WHEN t.id<>t.subject_id THEN nullif(btrim(t.payload->>'name'),'') END AS "topicName"
    FROM studio.studio_knowledge_topics t
    WHERE t.location_id=${locationId} AND t.subject_id=${subjectId}::uuid
      AND t.id=studio.studio_knowledge_current_topic(${locationId},${subjectId}::uuid,${topicId}::uuid)`)
    ?? { topicId: subjectId, topicName: null };
}

/** One change of a subject with its before and after text and cited quotes, or null when it is not a change of this subject. */
export async function getV2Change(locationId: string, subjectId: string, receiptId: string): Promise<V2Change | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(receiptId)) return null;
  const [row] = await studioDb.rows<ChangeRow>(Prisma.sql`
    SELECT ${rowSelect},studio.studio_knowledge_is_decision_maker(c.location_id,${access.app},${access.userId}) AS "canResolveConflict",
      EXISTS (SELECT FROM studio.studio_knowledge_paste_runs r
      JOIN studio.studio_jobs j ON (j.location_id,j.id)=(r.location_id,r.job_id)
      WHERE (r.location_id,r.version_id)=(c.location_id,c.paste_version_id) AND j.payload @> '{"localOnly":true}') AS "localPaste",
      EXISTS (SELECT FROM studio.studio_jobs j WHERE j.location_id=c.location_id
        AND j.id::text=c.receipt->>'sourceIntakeJobId' AND j.payload#>>'{projectAccess,policy,localOnly}'='true') AS "localProject",
      (c.actor_clerk_user_id,c.actor_app)=(${access.userId},${access.app}) AS mine,
      coalesce(nullif(btrim(concat_ws(' ',to_jsonb(u)->>'firstName',to_jsonb(u)->>'lastName')),''),to_jsonb(u)->>'name') AS "actorName"
    FROM studio.studio_knowledge_changes c
    LEFT JOIN public."User" u ON u."clerkId"=c.actor_clerk_user_id AND u."authRealm"::text=c.actor_app
    WHERE ${v2Reviewable(locationId, subjectId)} AND c.idempotency_key=${receiptId.toLowerCase()}
      AND ${v2ReviewVisible(access)}`);
  if (!row) return null;
  const receipt = asReceipt(row.receipt);
  const input = receipt.input ?? {};
  const base: Pick<V2Change, "id" | "kind" | "reason" | "automatic" | "why" | "createdAt" | "decidedAt" | "attribution" | "route" | "localPaste" | "localProject" | "videoConcept" | "canResolveConflict" | "effectiveFrom" | "effectiveUntil"> = {
    id: row.receiptId, kind: row.kind, reason: reasonOf(row), automatic: row.mode === "auto" && row.status === "applied",
    localPaste: row.localPaste, localProject: row.localProject, videoConcept: Boolean(receipt.videoConcept), canResolveConflict: row.canResolveConflict,
    effectiveFrom: input.effectiveDate, effectiveUntil: input.effectiveUntil,
    attribution: row.mine ? "You" : row.actorName || "Location account",
    route: receipt.videoConcept ? "Saved video concept" : row.localPaste ? "Paste processed by Ollama" : row.localProject ? "Project processed by Ollama" : row.mode !== "auto" ? "Subject review"
      : receipt.evidence?.[0]?.origin === "owner_decision" ? "Ask AI on paired Mac"
        : receipt.evidence?.[0]?.origin === "source_intake" ? "Source read on paired Mac" : "Paste on paired Mac",
    why: row.why, createdAt: new Date(row.createdAt).toISOString(), decidedAt: row.decidedAt ? new Date(row.decidedAt).toISOString() : null,
  };

  if (row.status !== "applied") {
    const readable = await studioDb.call<string[]>("studio_read_knowledge_pending_quotes", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId, p_receipt: receiptId,
    });
    const targetVisible = (receipt.evidence?.length ?? 0) > 0 && readable.length === receipt.evidence?.length;
    if (!targetVisible && (receipt.videoConcept || access.role !== "ADMIN")) return null;
    const targets = (input.targetIds ?? []).filter(isKnowledgeId);
    const heads = targets.length ? await studioDb.rows<Head>(Prisma.sql`
      SELECT h.id,h.statement,h.version::int AS version,h.topic_id AS "topicId",h.status,h.levels->>'headline' AS headline
      FROM studio.studio_knowledge_statement_heads h
      WHERE h.location_id=${locationId} AND h.subject_id=${subjectId}::uuid AND h.id=ANY(${targets}::uuid[])`) : [];
    const byId = new Map(heads.map(head => [head.id, head]));
    const expected = input.baseVersions ?? {};
    const staleRevision = targets.length > 0 && targets.some(id => {
      const head = byId.get(id);
      return !head || head.status !== "approved" || head.version !== expected[id];
    });
    const first = byId.get(targets[0] ?? "");
    const priorQuotes = first && row.conflict ? await revisionQuotes(access, first.id, first.version) : undefined;
    if (row.conflict && first && !priorQuotes?.length && access.role !== "ADMIN") return null;
    const edits = row.kind === "add" || row.kind === "revise" || row.kind === "merge";
    const pendingTopic = input.targetTopicId && isKnowledgeId(input.targetTopicId) ? input.targetTopicId : first?.topicId ?? subjectId;
    const topic = await reviewTopic(locationId, subjectId, pendingTopic);
    const stale = staleRevision || !!first && first.topicId !== topic.topicId;
    const levels = cleanPreparedReadingLevels(input.levels);
    return {
      ...base, ...topic, state: row.status, undone: false, stale, priorQuotes, draftScope: access.userId, levels,
      headline: receipt.videoConcept ? levels?.headline ?? null : first?.headline?.trim() || null,
      before: row.kind === "add" || row.kind === "link" ? null : first?.statement ?? null,
      after: edits ? input.text ?? null : row.kind === "confirm" ? first?.statement ?? null : null,
      linked: row.kind === "link" ? byId.get(targets[1] ?? "")?.statement ?? null : null,
      retiring: row.kind === "merge" ? targets.slice(1).flatMap(id => byId.get(id)?.statement ?? []) : [],
      quotes: (receipt.evidence ?? []).flatMap((item, index) => item.citation?.quote && readable.includes(item.citation.quote) ? [{
        id: `${row.receiptId}:${index}`, quote: item.citation.quote, title: item.title ?? "Pasted text", authority: asAuthority(item.authority),
        anchored: true, href: null, position: item.origin === "owner_decision" ? "Saved Ask AI message"
          : (item.origin === "source_intake" || item.origin === "video_concept") ? describeEvidencePosition({
            position: item.citation, positionStatus: "verified_text", byteRange: null,
          }) ?? "Saved quote" : pastePosition(item.citation.ordinal),
      }] : []),
      restored: null, authority: asAuthority(receipt.evidence?.[0]?.authority),
    };
  }

  const effects = await studioDb.rows<{
    statementId: string; role: string; previous: number | null; next: number; topicId: string; head: number; beforeText: string | null; afterText: string;
    headline: string | null; levels: unknown;
  }>(Prisma.sql`
    SELECT e.statement_id AS "statementId",e.role,e.previous_revision::int AS previous,e.new_revision::int AS next,st.topic_id AS "topicId",
      st.head_revision::int AS head,pr.full_text AS "beforeText",nr.full_text AS "afterText",nr.levels->>'headline' AS headline,nr.levels
    FROM studio.studio_knowledge_change_effects e
    JOIN studio.studio_knowledge_statements st ON (st.location_id,st.id)=(e.location_id,e.statement_id)
    JOIN studio.studio_knowledge_statement_revisions nr ON (nr.location_id,nr.statement_id,nr.revision_no)=(e.location_id,e.statement_id,e.new_revision)
    LEFT JOIN studio.studio_knowledge_statement_revisions pr ON (pr.location_id,pr.statement_id,pr.revision_no)=(e.location_id,e.statement_id,e.previous_revision)
    WHERE e.location_id=${locationId} AND e.change_id=${row.id}::uuid ORDER BY e.statement_id`);
  const main = effects.find(effect => effect.role !== "merged_away");
  const stale = effects.some(effect => effect.head !== effect.next) && !row.undoneBy;
  let restored: V2Change["restored"] = null;
  if (row.undoneBy && main) {
    const [undo] = await studioDb.rows<{ next: number; text: string }>(Prisma.sql`
      SELECT e.new_revision::int AS next,r.full_text AS text FROM studio.studio_knowledge_change_effects e
      JOIN studio.studio_knowledge_statement_revisions r ON (r.location_id,r.statement_id,r.revision_no)=(e.location_id,e.statement_id,e.new_revision)
      WHERE e.location_id=${locationId} AND e.change_id=${row.undoneBy}::uuid AND e.statement_id=${main.statementId}::uuid`);
    if (undo) restored = { text: undo.text, quotes: await revisionQuotes(access, main.statementId, undo.next) };
  }
  const linkOther = row.kind === "link" ? (input.targetIds ?? []) : [];
  const linkedHeads = linkOther.length ? await studioDb.rows<Head>(Prisma.sql`
    SELECT h.id,h.statement,h.version::int AS version,h.topic_id AS "topicId",h.status,h.levels->>'headline' AS headline FROM studio.studio_knowledge_statement_heads h
    WHERE h.location_id=${locationId} AND h.id=ANY(${linkOther.filter(isKnowledgeId)}::uuid[])`) : [];
  const linkedById = new Map(linkedHeads.map(head => [head.id, head]));
  const topicId = main?.topicId ?? (input.targetTopicId && isKnowledgeId(input.targetTopicId) ? input.targetTopicId : linkedById.get(linkOther[0] ?? "")?.topicId ?? subjectId);
  const linkHeadline = linkedById.get(linkOther[0] ?? "")?.headline;
  const quotes = main ? await revisionQuotes(access, main.statementId, main.next, receipt.videoConcept ? VIDEO_CONCEPT_CITATION_LIMIT : undefined) : [];
  if (main && !quotes.length && access.role !== "ADMIN") return null;
  return {
    ...base, ...await reviewTopic(locationId, subjectId, topicId), state: "applied", undone: !!row.undoneBy, stale, edited: !!receipt.edit, levels: cleanReadingLevels(main?.levels),
    headline: (main?.headline ?? (row.kind === "link" ? linkHeadline : null))?.trim() || null,
    before: main?.beforeText ?? (row.kind === "link" ? linkedById.get(linkOther[0] ?? "")?.statement ?? null : null),
    after: row.kind === "link" ? null : main?.afterText ?? null,
    linked: row.kind === "link" ? linkedById.get(linkOther[1] ?? "")?.statement ?? null : null,
    retiring: effects.filter(effect => effect.role === "merged_away").flatMap(effect => effect.beforeText ?? []),
    quotes,
    restored, authority: asAuthority(receipt.evidence?.[0]?.authority),
  };
}

export type ChangeAction = "keep" | "edit" | "skip" | "undo";

/** Runs one decision. Every answer of the commands comes back as an outcome object; only a refused call is an error. */
export async function executeV2Change(locationId: string, subjectId: string, action: ChangeAction, receiptId: string, requestId: string, editedText?: string): Promise<V2Outcome> {
  if (!isKnowledgeId(receiptId) || !isKnowledgeId(requestId) || !isKnowledgeId(subjectId)) throw new StudioCommandError("Check the Knowledge fields and try again.");
  const known = await studioDb.rows<{ one: number }>(Prisma.sql`
    SELECT 1 AS one FROM studio.studio_knowledge_changes c
    WHERE c.location_id=${locationId} AND c.subject_id=${subjectId}::uuid AND c.idempotency_key=${receiptId.toLowerCase()}`);
  if (!known.length) throw new StudioCommandError("This change is no longer available.", 404);
  const access = await requireOwnStudioCommandLocation(locationId);
  const keep = action === "keep" || action === "edit";
  const edit = editedText?.trim();
  if (action === "edit" && (!edit || Array.from(edit).length > 1200)) throw new StudioCommandError("Enter up to 1,200 characters for the edited takeaway.");
  const fn = keep ? "studio_apply_knowledge_update" : action === "skip" ? "studio_dismiss_knowledge_update" : "studio_undo_knowledge_update";
  const args = { p_location: access.locationId, p_app: access.app, p_user: access.userId, p_request: requestId.toLowerCase(), p_update: receiptId.toLowerCase(),
    ...(keep ? { p_mode: "owner", p_edits: action === "edit" ? { text: edit } : {} } : {}) };
  try {
    const result = parseV2Outcome(await studioDb.call<unknown>(fn, args));
    if (!result) throw new StudioCommandError("The result could not be confirmed. Try again to check the same request.", 503);
    return result;
  } catch (error) {
    if (!(error instanceof StudioDbError)) throw error;
    if (error.code === "42501") throw new StudioCommandError("An owner or admin with decision rights is required.", 403);
    if (error.code === "P0002") throw new StudioCommandError("This change is no longer available.", 404);
    if (error.code === "40001" || error.code === "40P01") throw new StudioCommandError("Knowledge changed. Reload and review the current state before retrying.", 409);
    if (error.code === "KW001" || error.code === "KW002") throw new StudioCommandError("Knowledge changes are not ready for this action yet.", 409);
    if (error.code === "KA004" && action === "edit") throw new StudioCommandError("Keep the saved video concept as written, or skip it.");
    if (error.code === "22023" && action === "edit") throw new StudioCommandError("Check the edited takeaway and try again.");
    if (error.code === "23505") throw new StudioCommandError("This request is already in use. Reload and review the current state.", 409);
    throw error;
  }
}


/**
 * The newest changes of every subject for the Knowledge home: pending proposals and applied changes that were not undone.
 * Each carries the statement headline (the saved one, or the proposed text when the statement has none yet) and its topic.
 */
export async function listLatestChanges(locationId: string, limit = 5): Promise<V2LatestChange[]> {
  const access = await getStudioAccess(locationId);
  if (!access) return [];
  const rows = await studioDb.rows<{
    id: string; subjectId: string; subjectName: string | null; topicName: string | null; kind: V2Kind; status: "pending" | "applied";
    conflict: boolean; pendingReason: string | null; headline: string | null; text: string | null; at: string;
  }>(Prisma.sql`
    SELECT c.idempotency_key AS id,c.subject_id AS "subjectId",subj.payload->>'name' AS "subjectName",c.kind,c.status,c.conflict,
      c.result->>'reason' AS "pendingReason",coalesce(c.decided_at,c.created_at) AS at,
      coalesce(eff.headline,hd.headline) AS headline,coalesce(eff.text,hd.text,c.receipt#>>'{input,text}') AS text,
      CASE WHEN tp.id=c.subject_id THEN NULL ELSE tp.payload->>'name' END AS "topicName"
    FROM studio.studio_knowledge_changes c
    JOIN studio.studio_knowledge_topics subj ON subj.location_id=c.location_id AND subj.id=c.subject_id AND subj.subject_id=subj.id
    CROSS JOIN (${knowledgeReader(access)}) reader
    LEFT JOIN LATERAL (
      SELECT nr.levels->>'headline' AS headline,nr.full_text AS text,st.topic_id::text AS topic_id,st.payload->>'visibility' AS visibility
      FROM studio.studio_knowledge_change_effects e
      JOIN studio.studio_knowledge_statements st ON (st.location_id,st.id)=(e.location_id,e.statement_id)
      JOIN studio.studio_knowledge_statement_revisions nr ON (nr.location_id,nr.statement_id,nr.revision_no)=(e.location_id,e.statement_id,e.new_revision)
      WHERE e.location_id=c.location_id AND e.change_id=c.id AND e.role<>'merged_away' ORDER BY e.statement_id LIMIT 1
    ) eff ON true
    LEFT JOIN LATERAL (
      SELECT h.levels->>'headline' AS headline,h.statement AS text,h.topic_id::text AS topic_id,h.payload->>'visibility' AS visibility
      FROM studio.studio_knowledge_statement_heads h
      WHERE c.status='pending' AND h.location_id=c.location_id AND h.id::text=c.receipt#>>'{input,targetIds,0}'
    ) hd ON true
    LEFT JOIN studio.studio_knowledge_topics tp ON tp.location_id=c.location_id AND tp.subject_id=c.subject_id
      AND tp.id=studio.studio_knowledge_current_topic(c.location_id,c.subject_id,coalesce(eff.topic_id,hd.topic_id,c.receipt#>>'{input,targetTopicId}')::uuid)
    WHERE c.location_id=${locationId} AND c.kind IN ('add','revise','merge','link','confirm') AND c.status IN ('pending','applied')
      AND c.undone_by_change_id IS NULL
      AND ${v2ReviewVisible(access)}
      AND (reader."canReadPrivate" OR (
        studio.studio_knowledge_topic_scope(subj.location_id,subj.id,subj.id)=0
        AND (tp.id IS NULL OR studio.studio_knowledge_topic_scope(tp.location_id,tp.subject_id,tp.id)=0)
        AND coalesce(eff.visibility,hd.visibility,'') NOT IN ('private','restricted')
      ))
    ORDER BY coalesce(c.decided_at,c.created_at) DESC,c.id LIMIT ${limit}`);
  return rows.map(row => ({
    id: row.id, subjectId: row.subjectId, subjectName: row.subjectName?.trim() || "Subject", topicName: row.topicName?.trim() || null,
    kind: row.kind, state: row.status,
    reason: row.status !== "pending" ? null : row.conflict || row.pendingReason === "conflict" ? "conflict" : "ask_first",
    headline: row.headline?.trim() || null, text: row.text, at: new Date(row.at).toISOString(),
  }));
}
