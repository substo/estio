import "server-only";
import type { BuildMemoryEvent, Prisma } from "@prisma/client";
import type { z } from "zod";
import { briefingQuery as query, chatBriefingQuery } from "./briefing-query";
import type { BuildAdmin } from "./project-access";
import { edgeSpec, nodeSpec } from "./contract";
import { resolveProductIdentity, type ProductSubject } from "./product-identity";
import { confirmedProductSubject } from "./product-identity-store";
import { verifyOwnerJournal } from "./product-memory-store";
import { type DirectBriefing, maxCandidates, maxEvents, withBriefingSnapshot } from "./subject-briefing";

export type BriefingSearchQuery = z.input<typeof query>;
type Tx = Prisma.TransactionClient;
type Edition = BriefingSearchQuery["app"];
type Candidate = { subject: ProductSubject; revision: number };
type Document = { id: string; kind: "label" | "guidance" | "link"; body: string };
const eventBudget = 4096;
const batchSize = 1024;
const linkBudget = 256;
const review = { status: "review", reason: "identity" } as const;
const unknown = { status: "unknown", reason: "no-match" } as const;

// Count indexed positions before fetching private text. Preview and approval
// reserve space for all three events before the first write.
async function historySizes(tx: Tx, projectId: string, app: Edition, ids: string[], shared: string[], additional = 0) {
  type Size = Pick<BuildMemoryEvent, "subjectId" | "app"> & { size: number };
  const sizes = await tx.$queryRaw<Size[]>`
    WITH targets AS (
      SELECT unnest(${ids}::text[]) AS id, ${app}::text AS app
      UNION ALL SELECT unnest(${shared}::text[]), 'both'
    ), batch AS (
      SELECT t.id, t.app FROM targets t CROSS JOIN LATERAL (
        SELECT e.position FROM "BuildMemoryEvent" e
        WHERE e."projectId" = ${projectId} AND e."subjectId" = t.id AND e.app = t.app
        ORDER BY e.position LIMIT ${maxEvents + 1}
      ) journal LIMIT ${eventBudget + 1}
    )
    SELECT id AS "subjectId", app, count(*)::int AS size FROM batch
    GROUP BY id, app ORDER BY id, app`;
  if (sizes.some(s => s.size > maxEvents) || sizes.reduce((n, s) => n + s.size, additional) > eventBudget) return;
  return sizes;
}

export async function canAppendRule(tx: Tx, projectId: string, app: Edition) {
  const rows = await tx.$queryRaw<{id:string; scope:string}[]>`
    SELECT id, spec->>'app' AS scope FROM "BuildNode"
    WHERE "projectId" = ${projectId} AND spec->>'app' IN (${app}, 'both') AND spec ? 'productIdentity'
    LIMIT ${maxCandidates + 1}`;
  if (rows.length > maxCandidates) return false;
  return !!await historySizes(tx, projectId, app, rows.map(row=>row.id),
    rows.filter(row=>row.scope==="both").map(row=>row.id), 3);
}

// Pack complete journals into bounded reads in the same snapshot. Never rank an incomplete set.
async function guidance(tx: Tx, projectId: string, app: Edition, candidates: Map<string, Candidate>, docs: Document[]) {
  const ids = [...candidates.keys()];
  const shared = ids.filter(id => candidates.get(id)!.subject.app === "both");
  const sizes = await historySizes(tx, projectId, app, ids, shared);
  if (!sizes) return false;
  for (let start = 0; start < sizes.length;) {
    let end = start, count = 0;
    while (end < sizes.length && count + sizes[end].size <= batchSize) {
      count += sizes[end].size;
      end++;
    }
    if (end === start) return false;
    const batch = sizes.slice(start, end);
    const rows = await tx.buildMemoryEvent.findMany({
      where: { projectId, OR: batch.map(({ subjectId, app }) => ({ subjectId, app })) },
      orderBy: { position: "asc" }, take: count + 1,
    });
    if (rows.length !== count) return false;
    const journals = new Map<string, BuildMemoryEvent[]>();
    for (const row of rows) {
      const key = row.app + "/" + row.subjectId;
      const journal = journals.get(key) ?? [];
      journal.push(row);
      journals.set(key, journal);
    }
    for (const { subjectId, app: scope, size } of batch) {
      const journal = journals.get(scope + "/" + subjectId);
      if (journal?.length !== size) return false;
      const { subject } = candidates.get(subjectId)!;
      if (scope !== app && !(scope === "both" && subject.app === "both")) throw new Error("Invalid scope");
      const { current } = verifyOwnerJournal({ projectId, app: scope, subjectId, subjects: [subject] }, journal);
      for (const unit of current) docs.push({ id: subjectId, kind: "guidance", body: unit.text });
    }
    start = end;
  }
  return true;
}

// Deliberately narrower than identity lookup. Only corroborate with the
// approved name of a directly linked, verified, explicitly scoped node.
async function links(tx: Tx, projectId: string, app: Edition, candidates: Map<string, Candidate>, docs: Document[]) {
  const rows = await tx.$queryRaw<{
    subjectId: string; id: string; spec: unknown; fromId: string; toId: string; kind: string; evidence: unknown;
  }[]>`
    SELECT s.id AS "subjectId", n.id, n.spec, e."fromId", e."toId", e.kind, e.evidence
    FROM "BuildEdge" e
    JOIN "BuildNode" s ON s."projectId" = e."projectId"
      AND s.id = CASE WHEN e.kind = 'contains' THEN e."toId" ELSE e."fromId" END
    JOIN "BuildNode" n ON n."projectId" = e."projectId"
      AND n.id = CASE WHEN e.kind = 'contains' THEN e."fromId" ELSE e."toId" END
    WHERE e."projectId" = ${projectId} AND s.id = ANY(${[...candidates.keys()]}::text[])
      AND s.spec->>'app' IN (${app}, 'both') AND n.spec->>'app' IN (${app}, 'both')
      AND n.spec->>'naming' = 'owner' AND n.spec->>'coverage' = 'confirmed'
      AND ((e.kind = 'contains' AND n.spec->>'kind' = 'page')
        OR (e.kind IN ('uses','reads','writes') AND n.spec->>'kind' = 'resource')
        OR (e.kind = 'governed-by' AND n.spec->>'kind' = 'rule'))
    LIMIT ${linkBudget + 1}`;
  if (rows.length > linkBudget) return false;
  for (const { subjectId, id, spec: raw, ...edge } of rows) {
    const spec = nodeSpec.parse(raw);
    const { kind } = spec;
    if (kind !== "page" && kind !== "resource" && kind !== "rule") continue;
    if (spec.draft || spec.watch || spec.observed.startsWith("Drafted by review ") ||
        (spec.app === "both" && id.startsWith("file-"))) continue;
    const parsed = edgeSpec.parse(edge);
    const link = { projectId, app: spec.app, id, relation: parsed.kind, evidence: parsed.evidence, spec: { ...spec, kind } };
    const { subject } = candidates.get(subjectId)!;
    const result = resolveProductIdentity({ projectId, app }, [{ ...subject, links: [link] }], { id: subjectId });
    if (result.status === "matched" && result.links[0]?.state === "verified")
      docs.push({ id: subjectId, kind: "link", body: spec.name });
  }
  return true;
}

const filler = new Set(["improve", "improving", "please", "better", "change", "fix", "help", "make", "want", "need"]);
const condition = /^(?:please )?what (?:happens|(?:should|would|will|could|might|can) happen) (?:if|when) (.+)$/;
function words(text: string) {
  const tokens = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  // Snowball can shorten a doubled consonant even when it belongs to
  // the root (e.g. "egging" → "eg"). Preserve these short verb roots.
  return tokens.map(token => token.replace(/^([aeiou]([bcdfghjklmnpqrstvwxyz])\2)(?:ing|ed)$/, "$1"));
}

// A leading breadcrumb can distinguish a named app from incidental single
// words elsewhere in a task. Only use confirmed labels in this edition.
// Do not guess from a page, a thread title, a release or a partial word.
function homePath(question: string, docs: Document[]) {
  const opening = /^(?:(?:please )?(?:fix|update|change|improve) )?([\p{L}\p{N}]+) home\s*(?:→|->)\s*[\p{L}\p{N}]/iu.exec(question.trim());
  if (!opening) return;
  const root = opening[1].toLowerCase();
  const labels = docs.filter(d => d.kind === "label");
  const roots = labels.filter(d => words(d.body)[0] === root);
  if (!roots.length) return;
  const [{ id }] = roots;
  if (roots.some(d => d.id !== id) || question.match(/→|->/g)?.length !== 1) return null;
  // A single label or a distinctive compound name can identify the app.
  // Never promote a generic prefix like "Add" from "Add source".
  if (!roots.some(d => words(d.body).length === 1 || /^\p{L}*\p{Ll}\p{Lu}/u.test(d.body))) return;
  const text = " " + words(question).join(" ") + " ";
  if (labels.some(d => d.id !== id && text.includes(" " + words(d.body).join(" ") + " "))) return null;
  return id;
}

// Stem and deduplicate in PostgreSQL. Combine the current name and approved
// aliases, then test ONE supporting document at a time. Never pool terms
// across journals, decisions or links. A link cannot introduce a subject.
async function rank(tx: Tx, question: string, docs: Document[], ownerChat: boolean) {
  const tokens = words(question);
  // PostgreSQL would drop an oversized lexeme and might then suggest a
  // product using only the other words. Keep that request on hold.
  if (tokens.some(word => Buffer.byteLength(word) >= 2047))
    return { status: "unavailable", reason: "search-limit" } as const;
  // Keep the entire condition. Request words such as "change" can be the
  // action after "if" or "when". Keep "happen" outside this opening.
  const text = tokens.join(" ").match(condition)?.[1] ?? tokens.filter(word => !filler.has(word)).join(" ");
  const documents = JSON.stringify(docs.map(d => ({ ...d, body: words(d.body).join(" ") })));
  if (Buffer.byteLength(documents) > 2 * 1024 * 1024)
    return { status: "unavailable", reason: "search-limit" } as const;
  const path = ownerChat ? homePath(question, docs) : undefined;
  if (path === null) return { status: "review", reason: "ambiguous" } as const;
  const rows = await tx.$queryRaw<{ id: string; covered: number; labels: number; support: number; total: number }[]>`
    WITH q AS (
      SELECT tsvector_to_array(to_tsvector('english', ${text})) AS terms
    ), hits AS MATERIALIZED (
      SELECT id, kind, ARRAY(
        SELECT unnest(terms) INTERSECT SELECT unnest(tsvector_to_array(to_tsvector('english', body)))
      ) AS matched
      FROM q, jsonb_to_recordset(${documents}::jsonb) d(id text, kind text, body text)
    ), names AS (
      SELECT id, array_agg(DISTINCT term) AS terms
      FROM hits CROSS JOIN LATERAL unnest(matched) term WHERE kind = 'label' GROUP BY id
    ), scores AS (
      SELECT h.id, cardinality(ARRAY(SELECT unnest(n.terms) UNION SELECT unnest(h.matched))) AS covered,
        coalesce(cardinality(n.terms), 0) AS labels,
        CASE WHEN kind = 'guidance' AND NOT (matched <@ coalesce(n.terms, '{}')) THEN 1 ELSE 0 END AS support
      FROM hits h LEFT JOIN names n USING (id)
      WHERE cardinality(matched) > 0 AND (kind <> 'link' OR n.id IS NOT NULL)
    ), best AS (
      SELECT DISTINCT ON (id) * FROM scores ORDER BY id, covered DESC, support DESC
    )
    SELECT best.*, cardinality(q.terms) AS total FROM best, q
    ORDER BY covered DESC, labels DESC, support DESC, (id = ${path ?? null}::text) DESC, id COLLATE "C" LIMIT 2`;
  const [first, second] = rows;
  if (!first) return unknown;
  // Never overrule stronger guidance or use the path to settle a
  // multi-term tie. The normal direct read still checks the exact revision.
  if (first.id === path && first.covered === 1 && first.labels === 1)
    return { status: "match", id: first.id } as const;
  if (second && first.covered === second.covered && first.labels === second.labels && first.support === second.support)
    return { status: "review", reason: "ambiguous" } as const;
  if (first.covered < 2 || first.covered * 3 < first.total * 2)
    return { status: "review", reason: "weak" } as const;
  return { status: "match", id: first.id } as const;
}

export type RelatedFeature = (tx:Tx)=>Promise<string|undefined>;
function search(input: BriefingSearchQuery, schema = query, related?:RelatedFeature) {
  return async (tx: Tx, projectId: string, direct: DirectBriefing) => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return review;
    const { app, selection, question } = parsed.data;
    if (selection) return selection.app === app ? direct(selection) : review;

    const rows = await tx.$queryRaw<{ id: string; spec: unknown; revision: number }[]>`
      SELECT id, spec, revision FROM "BuildNode"
      WHERE "projectId" = ${projectId} AND spec->>'app' IN (${app}, 'both') AND spec ? 'productIdentity'
      LIMIT ${maxCandidates + 1}`;
    if (rows.length > maxCandidates) return { status: "unavailable", reason: "identity-limit" } as const;
    if (!rows.length) return unknown;
    const candidates = new Map<string, Candidate>();
    const docs: Document[] = [];
    for (const row of rows) {
      if (candidates.has(row.id)) return review;
      const subject = confirmedProductSubject(projectId, row);
      candidates.set(row.id, { subject, revision: row.revision });
      for (const body of [subject.name, ...(subject.confirmedAliases ?? [])])
        docs.push({ id: row.id, kind: "label", body });
    }
    if (!await guidance(tx, projectId, app, candidates, docs))
      return { status: "unavailable", reason: "history-limit" } as const;
    if (!await links(tx, projectId, app, candidates, docs))
      return { status: "unavailable", reason: "link-limit" } as const;
    const match = await rank(tx, question, docs, schema === chatBriefingQuery);
    // Never use reported history to break a tie, bypass a limit or change
    // an explicit selection. Re-read the owner record in this snapshot.
    const id=match.status==="match" ? match.id :
      match.reason==="no-match" || match.reason==="weak" ? await related?.(tx) : undefined;
    if(!id || !candidates.has(id)) return match.status==="match" ? review : match;
    // Lock and project just the winner via 2.5a, retaining its conflict and
    // omission rules. No second request gate, page reads or fresh snapshot.
    const { subject, revision } = candidates.get(id)!;
    const result = await direct({ id, app, revision });
    if (result.status !== "found") return result;
    return { ...result, status: "advisory", subject: { ...result.subject, primaryArea: subject.primaryArea } } as const;
  };
}

/** Internal composition only. Finish all reads before the original account recheck. */
export function withBriefingSearch<T>(input: BriefingSearchQuery, compose: (
  tx: Tx, projectId: string, result: Awaited<ReturnType<ReturnType<typeof search>>>,
) => Promise<T>, issued?: BuildAdmin, source?: "owner-chat", related?:RelatedFeature) {
  const schema = issued && source === "owner-chat" ? chatBriefingQuery : query;
  return withBriefingSnapshot(async (tx, projectId, direct) =>
    compose(tx, projectId, await search(input, schema, schema===chatBriefingQuery ? related : undefined)(tx, projectId, direct)), issued);
}

/** Advisory evidence only. A question never selects a Talk subject or authorizes work. */
export function searchBriefing(input: BriefingSearchQuery) {
  return withBriefingSnapshot(search(input));
}

/** Keep ranking private. Only run it under the separate first-question gate. */
export async function searchNewConversation(
  verifier: import("./new-conversation-briefing").NewConversationVerifier,
  direct: (tx: Tx, projectId: string, input: Parameters<DirectBriefing>[0]) => ReturnType<DirectBriefing>,
) {
  const { readVerifiedQuestion } = await import("./new-conversation-briefing");
  return readVerifiedQuestion(verifier, (tx, projectId, input) =>
    search(input)(tx, projectId, target => direct(tx, projectId, target)));
}

// The server has already verified the dedicated connection and membership.
// Do not accept a caller-selected project, product or subject revision.
export function searchContextRules(tx:Tx,input:Pick<BriefingSearchQuery,"app"|"question">,direct:DirectBriefing,related?:RelatedFeature){
  return search({app:input.app,question:input.question},query,related)(tx,"estio-pilot",direct);
}
