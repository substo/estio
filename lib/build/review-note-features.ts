import "server-only";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@prisma/client";
import type { AssociationReview } from "./review-note-association-storage";
import { edgeSpec, featureId, nodeSpec } from "./contract";
import { activePage } from "./pages";
import { resolveProductIdentity } from "./product-identity";
import { pageFeatureLimit } from "./product-identity-api";
import { scannedPageApp } from "./product-identity-page";
import { confirmedProductSubject } from "./product-identity-store";
import { BuildForbidden } from "./project-access";
import type { LibraryReviewNote } from "./review-note";
import { reviewNoteFeaturesByteLimit, type ReviewNoteFeatures } from "./review-note-features-api";
import { withLibraryReviewNote, type ReviewHistoryEntry, type SavedNote } from "./review-note-history";
import { sourceFileId } from "./scanner";

const file = "app/(main)/studio/(tenant)/library/page.tsx";
const pageId = sourceFileId(file);
type Row = { id: string; spec: unknown; revision: number };
type Page = Row & { head: string };
type Link = Row & { edgeId: string; fromId: string; toId: string; evidence: unknown };
type Result = Omit<ReviewNoteFeatures, "eventId">;
type Candidate = Result["candidates"][number];

const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const boundary = /[\p{L}\p{M}\p{N}\p{Cs}_-]/u;
const common = new Set("add your first a the source sources search library studio button click submit open new for in to box field".split(" "));
const searchWords = /\b(search|find)\b/;
const importWords = /\b(import|add)\b/;
function mentions(text: string, label: string) {
  // Literal phrases only. Never combine fields, expand keys or parse note instructions.
  for (let i = text.indexOf(label); i !== -1; i = text.indexOf(label, i + 1)) {
    if (!boundary.test(text[i - 1] ?? "") && !boundary.test(text[i + label.length] ?? "")) return true;
  }
  return false;
}

function signals(note: LibraryReviewNote, name: string, aliases: readonly string[]) {
  const fields = [note.comment, note.goal ?? ""].map(normalize);
  const labels = [name, ...aliases].map(normalize);
  const { selection } = note;
  // Placement can veto a suggestion. It never supplies a name, alias or feature ID.
  const search = labels.some(s => searchWords.test(s));
  const add = labels.some(s => importWords.test(s));
  const placement: Candidate["placement"] = selection.kind !== "element" || search === add ? "unknown" :
    (selection.placement.key === "studio.library.search") === search ? "consistent" : "conflict";

  let match: Candidate["match"] = "none";
  for (const [i, label] of labels.entries()) {
    if (!fields.some(text => mentions(text, label))) continue;
    const words = new Set(label.match(/[\p{L}\p{N}]+/gu));
    if (!label.includes(" ") || words.size < 2 || ![...words].some(w => !common.has(w))) {
      if (match === "none") match = i === 0 ? "weak-name" : "weak-alias";
      continue;
    }
    match = i === 0 ? "name" : "alias";
    break;
  }
  return { match, placement };
}

function candidate(projectId: string, page: Page, spec: ReturnType<typeof nodeSpec.parse>, row: Link,
  note?: LibraryReviewNote): Candidate | undefined {
  const parsed = edgeSpec.safeParse({ fromId: row.fromId, toId: row.toId, kind: "contains", evidence: row.evidence });
  if (!parsed.success || row.fromId !== page.id || row.toId !== row.id) return;
  const { evidence, kind: relation } = parsed.data;
  if (evidence.coverage !== "confirmed") return;
  const subject = confirmedProductSubject(projectId, row, [
    { projectId, app: spec.app, id: page.id, spec: { ...spec, kind: "page" }, relation, evidence },
  ]);
  if (subject.kind !== "feature" || subject.primaryArea !== "Studio" ||
      (subject.app !== "estio" && subject.app !== "both")) return;
  const resolution = resolveProductIdentity({ projectId, app: "estio" }, [subject], { id: row.id });
  if (resolution.status !== "matched" || resolution.links.length !== 1) return;

  // reviewFeaturePage binds owner descriptions to a page revision, even on a
  // fresh scan whose implementation has never been verified. Keep the two distinct.
  const revision = `${page.id}:${page.revision}:${spec.sourceRevision}`;
  const distinct = revision + ":distinct-v1:";
  const described = evidence.source === "Owner described feature" && (evidence.revision === revision ||
    (row.edgeId === "contains-" + row.id && evidence.revision.startsWith(distinct) &&
      /^[a-f0-9]{64}$/.test(evidence.revision.slice(distinct.length))));
  if (!described && (evidence.source === "Owner described feature" || resolution.links[0].state !== "verified")) return;
  return {
    id: row.id, revision: row.revision, app: subject.app, name: subject.name,
    purpose: nodeSpec.parse(row.spec).purpose, link: described ? "owner-described" : "verified",
    ...(note ? signals(note, subject.name, subject.confirmedAliases ?? []) : { match: "none", placement: "unknown" }),
  };
}

function decide(note: LibraryReviewNote, changed: boolean, candidates: Candidate[], partial: boolean,
  hasDescriptions: boolean): Result {
  const review = (reason: Result["reason"]): Result => ({ status: "review", reason, partial, candidates });
  if (partial) return review("incomplete-links");
  if (!candidates.length) return review("no-feature");
  if (changed) return review("changed-revision");
  if (note.selection.kind !== "element") return review("page-or-region");
  if (candidates.length > 1) return { status: "choose", reason: "multiple-features", partial, candidates };
  const [{ placement, match }] = candidates;
  if (hasDescriptions || placement !== "consistent") return review("placement-uncertain");
  if (match !== "name" && match !== "alias") return review("weak-text");
  const opposing = note.selection.placement.key === "studio.library.search" ? importWords : searchWords;
  if ([note.comment, note.goal ?? ""].some(text => opposing.test(normalize(text)))) return review("competing-actions");
  return { status: "suggestion", reason: match === "alias" ? "linked-alias" : "linked-name", partial, candidates };
}

function incomplete(reason: "library-unavailable" | "incomplete-links" | "limit"): Snapshot {
  return { result: { status: "review", reason, partial: true, candidates: [] } };
}

/** Private owner advice only. No association, pin resolution, approval or work. */
export async function suggestLibraryNoteFeatures(eventId: string) {
  if (arguments.length !== 1) throw new BuildForbidden();
  return libraryNoteFeatures(eventId);
}

/** Keep the original POST actor and session across the body stream and the complete read. */
export async function readLibraryNoteFeatures(eventId: string, entry: ReviewHistoryEntry) {
  if (!entry) throw new BuildForbidden();
  const result = await libraryNoteFeatures(eventId, entry);
  return result && { eventId, ...result };
}

function libraryNoteFeatures(eventId: string, entry?: ReviewHistoryEntry) {
  return withLibraryReviewNote<Result>(eventId, async (tx, projectId, note) => {
    if (note.eventId !== eventId) throw new BuildForbidden();
    return (await matchLibraryFeatures(tx, projectId, note, !!entry)).result;
  }, entry);
}

// A page can contain descriptions and ideas as well as confirmed Product
// features. Keep the former in the review fingerprint, never in the choices.
function pageDescription(row: Link, page: Page, pageSpec: ReturnType<typeof nodeSpec.parse>) {
  if (!Number.isSafeInteger(row.revision) || row.revision < 1) return false;
  if (row.fromId !== page.id || row.toId !== row.id || !featureId.safeParse(row.id).success ||
      row.id.startsWith("pilot-") || row.edgeId.startsWith("library-link-")) return false;
  const feature = nodeSpec.safeParse(row.spec).data;
  if (!feature || feature.productIdentity || feature.watch || feature.draft || feature.kind !== "feature" ||
      feature.product !== "studio" || feature.app !== pageSpec.app || feature.naming !== "owner") return false;
  // A confirmed relationship to an unconfirmed idea describes the idea's
  // own revision. It cannot confirm a Product identity or a page placement.
  if (feature.coverage !== "confirmed") {
    const evidence = edgeSpec.shape.evidence.safeParse(row.evidence).data;
    return feature.app === "both" && feature.route !== pageSpec.route &&
      !/^feature-[a-f0-9]{24}$/.test(row.id) && !feature.observed.startsWith("Drafted by review ") &&
      !!evidence && isDeepStrictEqual(row.evidence, evidence) && evidence.coverage === "confirmed" &&
      evidence.source !== "Owner described feature" && evidence.source !== "Owner confirmed draft" &&
      evidence.revision === feature.sourceRevision && evidence.revision !== pageSpec.sourceRevision;
  }
  // The original page draft writer in store.ts used a generated identity.
  if (feature.route !== "/studio/library" ||
      feature.sourceRefs.length !== 1 || feature.sourceRefs[0] !== file ||
      !/^Drafted by review .+; confirmed by owner$/.test(feature.observed) ||
      !/^[a-f0-9]{40}:[a-f0-9]{64}$/.test(feature.sourceRevision)) return false;
  const key = createHash("sha256").update(page.id + ":" + feature.name.toLowerCase()).digest("hex").slice(0,24);
  return row.id === "feature-" + key && isDeepStrictEqual(row.evidence, {
    source: "Owner confirmed draft", coverage: "confirmed", revision: feature.sourceRevision,
  });
}

type Snapshot = { result: Result; page?: Page; links?: Link[]; descriptions?: Link[] };
// Setup checks the same inventory and links without loading a private observation.
export async function inspectLibraryLinks(tx: Pick<Prisma.TransactionClient, "$queryRaw">, projectId: string,
  note?: SavedNote): Promise<{ reason: "library-unavailable" | "limit" | "incomplete-links" } |
    { page: Page; links: Link[]; descriptions: Link[]; candidates: Candidate[]; partial: boolean }> {
  const pages = await tx.$queryRaw<Page[]>`
    SELECT n.id, n.revision, n.spec, c.worker->>'head' AS head
    FROM "BuildNode" n JOIN "BuildControl" c ON c."projectId" = n."projectId" AND c.id = 'build'
    WHERE n."projectId" = ${projectId} AND n.spec->>'kind' = 'page'
      AND n.spec->>'route' = '/studio/library' AND n.spec->>'app' IN ('estio', 'both')
      AND c.worker->>'head' ~ '^[a-f0-9]{40}$' AND c.worker->>'scannedAt' IS NOT NULL
    LIMIT 2`;
  const [page] = pages;
  if (pages.length !== 1 || page.id !== pageId) return { reason: "library-unavailable" };
  const parsed = nodeSpec.safeParse(page.spec);
  if (!parsed.success) return { reason: "library-unavailable" };
  const spec = parsed.data;
  const app = scannedPageApp(spec);
  if (!activePage({ id: page.id, spec }) || spec.watch || spec.product !== "studio" ||
      spec.sourceRefs[0] !== file || (app !== "estio" && app !== "both") ||
      !spec.observed.startsWith("Tracked source; ") || !/^[a-f0-9]{40}:[a-f0-9]{64}$/.test(spec.sourceRevision))
    return { reason: "library-unavailable" };

  const all = await tx.$queryRaw<Link[]>`
    SELECT e.id AS "edgeId", e."fromId", e."toId", e.evidence, n.id, n.revision, n.spec
    FROM "BuildEdge" e
    LEFT JOIN "BuildNode" n ON n."projectId" = e."projectId"
      AND n.id = CASE WHEN e."fromId" = ${page.id} THEN e."toId" ELSE e."fromId" END
    WHERE e."projectId" = ${projectId} AND e.kind = 'contains'
      AND (e."fromId" = ${page.id} OR e."toId" = ${page.id})
      AND (n.spec->>'app' IS DISTINCT FROM 'substo') AND (n.spec->>'kind' IS DISTINCT FROM 'process')
    ORDER BY n.id COLLATE "C" LIMIT ${pageFeatureLimit + 1}`;
  if (all.length > pageFeatureLimit) return { reason: "limit" };
  if (new Set(all.map(row => row.id)).size !== all.length ||
      new Set(all.map(row => row.edgeId)).size !== all.length) return { reason: "incomplete-links" };
  const links: Link[] = [], descriptions: Link[] = [];
  const candidates: Candidate[] = [];
  let partial = false;
  for (const row of all) {
    if (pageDescription(row, page, spec)) {
      descriptions.push(row);
      continue;
    }
    links.push(row);
    let item;
    try { item = candidate(projectId, page, spec, row, note); }
    catch { /* Missing or malformed identity. Never expose the source or promote a surviving match. */ }
    if (!item) partial = true;
    else candidates.push(item);
  }
  return { page, links, descriptions, candidates, partial };
}

async function matchLibraryFeatures(tx: Pick<Prisma.TransactionClient, "$queryRaw">, projectId: string,
  note: SavedNote, includeEvent: boolean): Promise<Snapshot> {
  const inspection = await inspectLibraryLinks(tx, projectId, note);
  if ("reason" in inspection) return incomplete(inspection.reason);
  const { page, links, descriptions, candidates, partial } = inspection;
  const result = decide(note, page.head !== note.release.revision, candidates, partial, descriptions.length > 0);
  const output = includeEvent ? { eventId: note.eventId, ...result } : result;
  if (Buffer.byteLength(JSON.stringify(output)) > reviewNoteFeaturesByteLimit) return incomplete("limit");
  return { result, page, links, descriptions };
}

/** Internal only. Called inside the original author's guarded transaction.
 * Never spread this result into a browser response. */
export async function libraryAssociationSnapshot(tx: Pick<Prisma.TransactionClient, "$queryRaw">, projectId: string, note: SavedNote) {
  const { result, page, links, descriptions = [] } = await matchLibraryFeatures(tx, projectId, note, true);
  const choices = { eventId: note.eventId, ...result };
  const unavailable = { choices, review: null, identity: null };
  if (result.partial || !page || !links) return unavailable;
  const pageSourceRevision = nodeSpec.parse(page.spec).sourceRevision;
  if ((page.spec as { sourceRevision: string }).sourceRevision !== pageSourceRevision) return unavailable;

  // edgeSpec trims text. Check the original revision and description marker
  // before accepting that interpretation. Preserve the exact evidence for v1.
  const directed: AssociationReview["links"] = [];
  for (const { edgeId, fromId, toId, evidence } of links) {
    const raw = evidence as AssociationReview["links"][number]["evidence"];
    if (raw.revision !== raw.revision.trim() ||
        (raw.source.trim() === "Owner described feature" && raw.source !== raw.source.trim())) return unavailable;
    directed.push({ id: edgeId, fromId, toId, kind: "contains", evidence: raw });
  }
  const review: AssociationReview = { choices, inventoryHead: page.head, pageId: page.id,
    pageRevision: page.revision, pageSourceRevision, links: directed };
  // Bind even a change to confirmation history that leaves the visible match unchanged.
  return { choices, review, identity: [page.spec, ...links.map(row => row.spec), ...descriptions] };
}
