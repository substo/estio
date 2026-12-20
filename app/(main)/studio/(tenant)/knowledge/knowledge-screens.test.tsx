import React from "react";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { KnowledgeSubjectSummary } from "@/lib/studio/knowledge-base";
import type { TopicLayers } from "@/lib/studio/knowledge-synthesis";
import type { KnowledgeScreenEvidence, KnowledgeTakeaway, KnowledgeUpdateCard } from "@/lib/studio/knowledge-screens-data";
import { SubjectLearningMode } from "./subjects/[subjectId]/settings/learning-mode";
import KnowledgeError from "./error";
import KnowledgeLoading from "./loading";
import { EmptyKnowledge, KnowledgeNav } from "./screen-ui";
import { KnowledgeBriefPanel } from "./subjects/[subjectId]/brief";
import { SubjectTakeaways } from "./subjects/[subjectId]/takeaways";
import { SubjectCards } from "./subjects/subject-cards";
import { SubjectArtwork } from "./subjects/subject-artwork";
import { SourceImpactCounts } from "../../_components/source-impact-counts";
import { UpdateCard } from "./_review/update-card";
import { withReadingLevel } from "@/lib/studio/knowledge-screens-presenter";

Object.assign(globalThis, { React });

const id = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const sourceId = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
const evidence: KnowledgeScreenEvidence = {
  id, sourceId, title: "Creator walkthrough", savedSource: true, authority: "expert",
  citation: { quote: "Our $97 membership launched.", start_sec: 65 },
  sourceUrl: "https://www.youtube.com/watch?v=i4z0kCcByY8",
};

const summary = (over: Partial<KnowledgeSubjectSummary> = {}): KnowledgeSubjectSummary => ({
  id, name: "Platform", subject: { template: "platform", lenses: ["offer"], is_our_business: true },
  headline: "Three creators launched memberships.", stale: true, pending_updates: 3, lensCounts: { offer: 4 }, topicCount: 6, sourceCount: 1, ...over,
});

test("Subject cards are Form tiles: generated artwork, title, topic and source counts, an arrow, and the waiting-updates link", () => {
  const html = renderToStaticMarkup(<SubjectCards subjects={[summary(), summary({ id: sourceId, name: "Real estate", topicCount: 1, sourceCount: 5, pending_updates: 0, subject: { template: "platform", lenses: [], is_our_business: false } })]} />);
  assert.match(html, /class="kf-card"[^]*class="kf-art" data-size="card"[^]*<svg[^]*<h2><a href="\/studio\/knowledge\/subjects\/72627b67-3bb2-4298-ba88-4ef41ca25c40">Platform<\/a><\/h2>/);
  assert.match(html, /<p class="kf-card-meta">6 topics · 1 source<\/p>/);
  assert.match(html, /<p class="kf-card-meta">1 topic · 5 sources<\/p>/);
  assert.match(html, new RegExp(`/studio/knowledge/subjects/${id}\\?updates=1`));
  assert.match(html, /3 updates waiting/);
  assert.match(html, /Our business/);
  // Each subject draws its own shape; the artwork is decoration, hidden from assistive tech, with no image file or data URL.
  const art = html.match(/<svg viewBox[^]*?<\/svg>/g) ?? [];
  assert.equal(art.length, 2);
  assert.notEqual(art[0], art[1]);
  assert.match(html, /class="kf-art"[^>]*aria-hidden="true"/);
  assert.doesNotMatch(html, /<img|data:image|base64|\.png|\.webp/);
  // The old card text is gone: Form cards carry no summary line or lens counts.
  assert.doesNotMatch(html, /Three creators launched|Summary needs refresh|Offers/);
});

test("the artwork is the same on every render and carries both colour modes as variables", () => {
  const first = renderToStaticMarkup(<SubjectArtwork seed={id} />);
  assert.equal(first, renderToStaticMarkup(<SubjectArtwork seed={id} />));
  assert.match(first, /data-size="header"/);
  for (const name of ["--a-card1-l", "--a-card1-d", "--a1-face-l", "--a1-face-d", "--a2-side-l", "--a2-hi-d"]) assert.match(first, new RegExp(`${name}:hsl\\(`));
  assert.notEqual(first, renderToStaticMarkup(<SubjectArtwork seed={sourceId} />));
});

const homeChange = (over: Partial<import("./knowledge-home").HomeChange> = {}) => ({
  id: sourceId, href: `/studio/knowledge/subjects/${id}?updates=1&update=${sourceId}`, title: "One account can access several Locations.",
  subjectName: "Platform", topicName: "Locations", when: "8 min ago", waiting: false, ...over,
});
const home = async (props: Partial<React.ComponentProps<typeof import("./knowledge-home").KnowledgeHome>> = {}) => {
  mockClient();
  const { KnowledgeHome } = await import("./knowledge-home");
  return renderToStaticMarkup(<KnowledgeHome subjects={[summary(), summary({ id: sourceId, name: "Real estate in Cyprus", pending_updates: 0 })]}
    changes={[homeChange(), homeChange({ id: id, title: "The pilot requires approval.", topicName: null, waiting: true, when: "1 hr ago" })]}
    create={<button>Add subject</button>} extra={<a href="/studio/knowledge?view=takeaways">All takeaways</a>} {...props} />);
};

test("the Knowledge home in Form: title with Add subject, search first, subject cards, then the latest changes", async () => {
  const html = await home();
  assert.match(html, /<main class="knowledge-form kf-home studio-visual"/);
  assert.ok(html.indexOf(">Knowledge</h1>") < html.indexOf("Add subject") && html.indexOf("Add subject") < html.indexOf('role="search"')
    && html.indexOf('role="search"') < html.indexOf("kf-cards") && html.indexOf("kf-cards") < html.indexOf("Latest changes"));
  assert.match(html, /<input[^>]*type="search"[^>]*aria-label="Search Knowledge"[^>]*aria-keyshortcuts="\/"/);
  assert.match(html, /<kbd aria-hidden="true">\/<\/kbd>/);
  assert.match(html, /Real estate in Cyprus/);
  assert.match(html, /<h2>Latest changes<\/h2>/);
  assert.match(html, /class="kf-latest-title block">One account can access several Locations\./);
  assert.match(html, /Platform · Locations<\/span>/);
  assert.match(html, /Platform · Waiting for you<\/span>/);
  assert.match(html, />8 min ago<\/span>/);
  assert.match(html, new RegExp(`href="/studio/knowledge/subjects/${id}\\?updates=1&amp;update=${sourceId}"`));
  assert.match(html, /All takeaways/);
  // Only controls that work are shown: no view or filter icon, no See all.
  assert.doesNotMatch(html, /See all|aria-label="(View|Filter)/);
});

test("the reading level link keeps topic filters and the citation fragment", () => {
  assert.equal(withReadingLevel("/studio/knowledge/subjects/example?topic=room&page=2&level=1#citations", 3),
    "/studio/knowledge/subjects/example?topic=room&page=2&level=3#citations");
  assert.equal(withReadingLevel("/studio/knowledge/subjects/example#citations", 2),
    "/studio/knowledge/subjects/example?level=2#citations");
});

test("the home shows no latest-changes list when nothing changed, and its cards still come first", async () => {
  const html = await home({ changes: [] });
  assert.doesNotMatch(html, /Latest changes/);
  assert.match(html, /kf-cards/);
});

test("the first-run home has one clear action, no search and no cards", async () => {
  const page = await import("node:fs").then(fs => fs.readFileSync(new URL("./page.tsx", import.meta.url), "utf8"));
  assert.match(page, /className="kf-empty"[^]*No subjects yet[^]*\{create\}/);
  assert.match(page, /!subjects\.length\) return/);
});

test("the home slash shortcut focuses search only when no field has the keys", async () => {
  const { isSlashShortcut } = await import("./knowledge-home");
  const key = (over: Record<string, unknown> = {}) => ({ key: "/", ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, target: { tagName: "BODY", closest: () => null }, ...over }) as never;
  assert.equal(isSlashShortcut(key()), true);
  assert.equal(isSlashShortcut(key({ target: { tagName: "INPUT" } })), false);
  assert.equal(isSlashShortcut(key({ target: { tagName: "TEXTAREA" } })), false);
  assert.equal(isSlashShortcut(key({ target: { tagName: "DIV", isContentEditable: true } })), false);
  assert.equal(isSlashShortcut(key({ target: { tagName: "DIV", closest: () => ({}) } })), false);
  assert.equal(isSlashShortcut(key({ metaKey: true })), false);
  assert.equal(isSlashShortcut(key({ key: "a" })), false);
});

test("the home layout holds at 390px and in dark mode, and keeps motion off for reduced motion", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./knowledge-form.css", import.meta.url), "utf8");
  // Two cards side by side on a phone, the time column drops under the title row layout, and long names wrap.
  assert.match(css, /\.kf-cards \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(max-width: 620px\) \{\s*\.kf-card \{ min-height: 13\.5rem; \}[^]*?\.kf-latest a \{ grid-template-columns: auto minmax\(0, 1fr\) auto;/);
  assert.match(css, /\.kf-card h2 \{[^}]*overflow-wrap: anywhere/);
  // Dark mode swaps the artwork variable set; the page canvas and ink come from the dark Form tokens.
  assert.match(css, /\.dark \.knowledge-form \.kf-art \{[^}]*--a1-face: var\(--a1-face-d\)/);
  // The artwork's only motion is an entry fade, and the reduced-motion rule switches every animation off.
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.knowledge-form \*, [^}]*animation: none !important/);
  assert.doesNotMatch(css, /url\(|data:image/);
});

test("Knowledge home navigation keeps All takeaways reachable and the first-run action explicit", () => {
  const html = renderToStaticMarkup(<><KnowledgeNav current="subjects" /><EmptyKnowledge title="No subjects yet" action={<button>New subject</button>}>Group your takeaways.</EmptyKnowledge></>);
  assert.match(html, /href="\/studio\/knowledge\?view=takeaways"[^>]*>All takeaways/);
  assert.match(html, /No subjects yet/);
  assert.match(html, /<button>New subject<\/button>/);
});

test("brief renders real Markdown and an accessible takeaway link inside a native disclosure", () => {
  const brief: TopicLayers = { headline: "Headline", summary: "Short synthesis.",
    brief: `## Offers\n\n- **Membership** [t:${id}]\n- Literal \`[t:${id}]\`\n\n<script>bad()</script>`,
    citedInsights: [id], stale: false, pinned: true, model: null, coverage: null, generatedAt: null };
  const html = renderToStaticMarkup(<KnowledgeBriefPanel brief={brief} />);
  assert.match(html, /Short synthesis/);
  assert.match(html, /Pinned/);
  assert.match(html, /<details[^>]*><summary[^>]*>.*Read the full brief/);
  assert.match(html, /<h3>Offers<\/h3>/);
  assert.match(html, /<li><strong>Membership<\/strong>/);
  assert.match(html, new RegExp(`href="/studio/knowledge/${id}#citations"[^>]*>Takeaway 1`));
  assert.match(html, /<code>\[t:/);
  assert.doesNotMatch(html, /<script|Refresh summary/);
});

test("subject comparison discloses speaker claims and links to the passage and original timestamp", () => {
  const takeaway: KnowledgeTakeaway = { id, topicId: id, statement: "Membership costs $97", kind: "claim", lens: "offer", authority: "expert",
    entities: [{ id, name: "Creator A", kind: "creator", role: "by" }], evidence: [evidence], evidenceCount: 1, independentlySupported: false };
  const html = renderToStaticMarkup(<SubjectTakeaways takeaways={[takeaway]} category="Offers" />);
  assert.match(html, /Creator A/);
  assert.match(html, /Unverified speaker claim/);
  assert.match(html, /<details[^>]*><summary/);
  assert.match(html, /Our \$97 membership launched/);
  assert.match(html, new RegExp(`/studio/library/${sourceId}\\?citationEvidence=${id}#transcript`));
  assert.match(html, /&amp;t=65"[^>]*>Open at 00:01:05/);
  assert.doesNotMatch(renderToStaticMarkup(<SubjectTakeaways takeaways={[{ ...takeaway, independentlySupported: true }]} />), /Unverified speaker claim/);
});

test("review card names the revision and shows the reason with the earlier and proposed text", () => {
  const card: KnowledgeUpdateCard = {
    update: {
      id, subject_id: id, topic_id: id, action: "revise", target_insight_id: id, target_version: 1,
      proposed_lens: "pricing", proposed_topic_path: [], proposed_entities: [], proposed_statement: "$55 per month", proposed_summary: "The monthly price increases to $55.",
      proposed_kind: null, authority: "official", reasoning: "The price changed.", evidence_refs: [],
      status: "proposed", decided_by: null, decided_at: null, produced_by_job_id: null, model: null,
      idempotency_key: "price-change", created_at: "2026-12-01", undone_by: null, undone_at: null, decision: null,
    },
    target: null, added: null,
    before: "$50 per month", after: "$55 per month", evidence: [
      { ...evidence, watch: { id, subject_id: id, trust_auto_apply: false, enabled: true } },
      { ...evidence, watch: { id, subject_id: id, trust_auto_apply: false, enabled: true } },
      { ...evidence, watch: { id: sourceId, subject_id: id, trust_auto_apply: true, enabled: true } },
    ],
  };
  const html = renderToStaticMarkup(<UpdateCard card={card} subjectName="Platform" headingId="price-change" topics={[{ id, path: ["Pricing"] }]} sourceAction={() => <button>Always apply from this source</button>} />);
  assert.match(html, /Ask me first/);
  assert.match(html, /Apply automatically/);
  assert.equal(html.match(/Always apply from this source/g)?.length, 1);
  assert.match(html, /<dt[^>]*>Before<\/dt><dd[^>]*>\$50 per month/);
  assert.match(html, /<dt[^>]*>Proposed change<\/dt><dd[^>]*>\$55 per month/);
  assert.match(html, /Revises “Pricing”/);
  assert.match(html, /The monthly price increases to \$55/);
  assert.match(html, /Why this was proposed[^]*The price changed/);
});

test("route states announce loading and give the error state a retry action", () => {
  const loading = renderToStaticMarkup(<KnowledgeLoading />);
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /role="status"[^>]*>Loading Knowledge/);
  const error = renderToStaticMarkup(<KnowledgeError reset={() => {}} />);
  assert.match(error, /role="alert"/);
  assert.match(error, /<button[^>]*>Try again<\/button>/);
});

test("Sources list shows pasted notes and Library items by name without schedule controls", async () => {
  const { SubjectSourcesList } = await import("./subjects/[subjectId]/settings/subject-sources-list");
  const base = { enabled: true, watchId: null, libraryRecordId: null, lastReadAt: null };
  const html = renderToStaticMarkup(<SubjectSourcesList sources={[
    { ...base, id, kind: "pasted_notes", name: "Pasted notes", excerptCount: 3, lastExcerptAt: "2026-12-01T10:00:00Z" },
    { ...base, id: sourceId, kind: "library_item", name: "Creator walkthrough", libraryRecordId: sourceId, excerptCount: 1, lastExcerptAt: null },
    { ...base, id: "w", kind: "website", name: "Docs site", watchId: id, excerptCount: 9, lastExcerptAt: null },
  ]} />);
  assert.match(html, /Pasted notes/);
  assert.match(html, /3 excerpts · Last paste/);
  assert.match(html, new RegExp(`href="/studio/library/${sourceId}"[^>]*>Creator walkthrough`));
  assert.match(html, /1 excerpt</);
  assert.doesNotMatch(html, /Docs site|Check|Every/);
  assert.equal(renderToStaticMarkup(<SubjectSourcesList sources={[]} />), "");
});

const statementId = "72627b67-3bb2-4298-ba88-4ef41ca25c42";
const evidenceId = "72627b67-3bb2-4298-ba88-4ef41ca25c43";
const savedEvidence = (over: Record<string, unknown> = {}, source: Record<string, unknown> = {}) => ({
  statementId, revision: 2, evidenceId, subjectId: id, topicId: id, headRevision: 2, historical: false, statementText: "Members pay $97 a month.",
  quote: "Our $97 membership launched.", relation: "supports", authority: "expert",
  source: { name: "Creator walkthrough", kind: "library_item", url: null, removed: false, recordId: sourceId, originalSaved: true, ...source },
  capturedAt: "2026-12-01T10:00:00Z", fingerprint: "a".repeat(64), positionStatus: "verified_text" as const, positionReason: null,
  byteRange: { start: 12, end: 41 }, position: { start_sec: 65 }, fromSnapshot: false, ...over,
});

test("A saved citation opens the saved evidence viewer; a source without one opens its Library record", async () => {
  const { EvidenceQuote } = await import("./screen-ui");
  const viewer = renderToStaticMarkup(<ul><EvidenceQuote evidence={{ ...evidence, statementId, revision: 2 }} /></ul>);
  assert.match(viewer, new RegExp(`href="/studio/knowledge/evidence/${statementId}/2/${id}"[^>]*>Creator walkthrough`));
  assert.match(viewer, new RegExp(`id="evidence-open-${id}"`));
  assert.doesNotMatch(viewer, /\/studio\/library\//);
  const library = renderToStaticMarkup(<ul><EvidenceQuote evidence={{ ...evidence, id: null }} /></ul>);
  assert.match(library, new RegExp(`href="/studio/library/${sourceId}"`));
  const none = renderToStaticMarkup(<ul><EvidenceQuote evidence={{ ...evidence, id: null, savedSource: false, title: "Pasted notes" }} /></ul>);
  assert.doesNotMatch(none, /href="\/studio\/(library|knowledge\/evidence)/);
});

test("The saved evidence viewer shows the quote, relation, source, capture date, version and position", async () => {
  mockClient();
  const { SavedEvidenceViewer } = await import("./evidence/saved-evidence-viewer");
  const html = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence()} />);
  assert.match(html, /<blockquote[^>]*data-testid="evidence-quote"[^>]*>Our \$97 membership launched\./);
  assert.match(html, /<h1[^>]*>Creator walkthrough<\/h1>/);
  assert.match(html, /Relation<\/dt><dd>Supports/);
  assert.match(html, /Library item/);
  assert.match(html, /Dec 1, 2026/);
  assert.match(html, /<code title="a{64}">a{12}<\/code>/);
  assert.match(html, /1:05 · Bytes 12–41 · Quote matched exactly in the saved text/);
  assert.match(html, /Statement, revision 2/);
  assert.match(html, new RegExp(`href="/studio/library/${sourceId}\\?citationEvidence=${evidenceId}#transcript"[^>]*>Open original`));
  assert.doesNotMatch(html, /evidence-historical|evidence-original-missing|evidence-position-unverified/);
  assert.match(html, />Back<\/button>/);
});

test("Saved video evidence keeps a timestamp range and links to the original slide capture", async () => {
  mockClient();
  const { SavedEvidenceViewer } = await import("./evidence/saved-evidence-viewer");
  const speech = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence({
    positionStatus: "verified_native", position: { type: "speech", start_sec: 65.125, end_sec: 71.5 },
  })} />);
  assert.match(speech, /1:05\.125–1:11\.5/);
  assert.match(speech, new RegExp(`/studio/library/${sourceId}\\?citationStatement=${statementId}&amp;citationRevision=2&amp;citationEvidence=${evidenceId}#transcript`));
  const slide = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence({
    positionStatus: "verified_native", position: { type: "ocr", start_sec: 65, slide: 2, transcriptionId: evidenceId, frameIndex: 1 },
  })} />);
  assert.match(slide, /Slide 2 · 1:05/);
  assert.match(slide, new RegExp(`/studio/video-frames/${evidenceId}/1"[^>]*>Open saved slide`));
});

test("A removed video still links to its verified correction quote", async () => {
  mockClient();
  const { SavedEvidenceViewer } = await import("./evidence/saved-evidence-viewer");
  const html = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence({
    positionStatus: "verified_native", fromSnapshot: true,
    position: { type: "speech", recordId: sourceId, correctionRevisionId: id, transcriptionId: evidenceId,
      chunkIndex: 0, segment: 2, segmentStart: 2, segmentEnd: 30, start_sec: 65 },
  }, { removed: true, recordId: null, originalSaved: false })} />);
  assert.match(html, /Corrected speech, characters 3–30 · Position verified in the source/);
  assert.match(html, new RegExp(`/studio/library/${sourceId}\\?citationStatement=${statementId}&amp;citationRevision=2&amp;citationEvidence=${evidenceId}#transcript"[^>]*>Open saved transcript quote`));
  assert.match(html, /Our \$97 membership launched\./);
});

test("A historical revision says so and still shows its own quote and statement text", async () => {
  mockClient();
  const { SavedEvidenceViewer } = await import("./evidence/saved-evidence-viewer");
  const html = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence({ revision: 1, headRevision: 3, historical: true, statementText: "Members pay $79 a month.", quote: "The old price was $79." })} />);
  assert.match(html, /data-testid="evidence-historical"[^>]*>Earlier revision 1\. The current revision is 3\./);
  assert.match(html, /The old price was \$79\./);
  assert.match(html, /Members pay \$79 a month\./);
});

test("A removed or missing original keeps the saved quote, names the source and offers no original link", async () => {
  mockClient();
  const { SavedEvidenceViewer } = await import("./evidence/saved-evidence-viewer");
  const removed = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence({}, { removed: true, recordId: null, url: "https://example.com/video" })} />);
  assert.match(removed, /data-testid="evidence-original-missing"[^>]*>The original item was removed\. This quote, source name and position/);
  assert.match(removed, /Creator walkthrough/);
  assert.doesNotMatch(removed, /Open original/);
  const gone = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence({ fromSnapshot: true }, { originalSaved: false, recordId: null })} />);
  assert.match(gone, /The original text is no longer saved\./);
  assert.match(gone, /Our \$97 membership launched\./);
  assert.doesNotMatch(gone, /Open original/);
  const safe = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence({}, { recordId: null, url: "javascript:alert(1)" })} />);
  assert.doesNotMatch(safe, /javascript:/);
});

test("An unverified or quote-only position is labelled and carries no byte range", async () => {
  mockClient();
  const { SavedEvidenceViewer } = await import("./evidence/saved-evidence-viewer");
  const unverified = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence({ positionStatus: "unverified", byteRange: null, positionReason: "quote occurs more than once in saved source text", position: {} })} />);
  assert.match(unverified, /data-testid="evidence-position-unverified"[^>]*>The position in the source is not verified: quote occurs more than once/);
  assert.doesNotMatch(unverified, /Bytes /);
  const only = renderToStaticMarkup(<SavedEvidenceViewer evidence={savedEvidence({ positionStatus: "quote_only", byteRange: null, position: {} })} />);
  assert.match(only, /Only the saved quote is available/);
  assert.match(only, /Not recorded|Saved quote only/);
});

test("the saved evidence route opens the exact revision and rejects unavailable or malformed addresses", async () => {
  const lookups: unknown[][] = [];
  mockClient();
  mock.module("@/lib/studio/route-context", { namedExports: { studioRouteParams: async (params: Promise<object>) => ({ ...(await params), locationId: "loc" }) } });
  mock.module("@/lib/studio/knowledge-subject-sources", { namedExports: { getSavedEvidence: async (...args: unknown[]) => {
    lookups.push(args);
    if (args[0] !== "loc" || args[1] !== statementId || args[3] !== evidenceId) return null;
    if (args[4] === true) return args[2] === 4
      ? savedEvidence({ revision: 4, headRevision: 4, historical: false, quote: "The effective quote." }) : null;
    return args[2] === 1
      ? savedEvidence({ revision: 1, headRevision: 2, historical: true, quote: "The archived quote." })
      : null;
  } } });
  mock.module("@/lib/studio/subject-creation", { namedExports: { subjectCreationCitation: async () => assert.fail("Unexpected creation citation lookup") } });
  const { default: Page } = await import("./evidence/[statementId]/[revision]/[evidenceId]/page");
  const searchParams = Promise.resolve({});
  const historical = renderToStaticMarkup(await Page({ params: Promise.resolve({ statementId, revision: "1", evidenceId }), searchParams }));
  assert.match(historical, /The archived quote/);
  assert.match(historical, /Earlier revision 1\. The current revision is 2\./);
  const currentQuery = Promise.resolve({ current: "1" });
  const current = renderToStaticMarkup(await Page({ params: Promise.resolve({ statementId, revision: "4", evidenceId }), searchParams: currentQuery }));
  assert.match(current, /The effective quote/);
  assert.doesNotMatch(current, /Earlier revision|current revision is/);
  await assert.rejects(() => Page({ params: Promise.resolve({ statementId, revision: "5", evidenceId }), searchParams: currentQuery }), /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  await assert.rejects(() => Page({ params: Promise.resolve({ statementId, revision: "2", evidenceId }), searchParams }), /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  await assert.rejects(() => Page({ params: Promise.resolve({ statementId, revision: "2x", evidenceId }), searchParams }), /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  assert.deepEqual(lookups, [["loc", statementId, 1, evidenceId], ["loc", statementId, 4, evidenceId, true],
    ["loc", statementId, 5, evidenceId, true], ["loc", statementId, 2, evidenceId]],
    "a malformed revision never reaches the database");
});

test("Focus returns to the control that opened a citation, once", async () => {
  const { rememberEvidenceOpener, restoreEvidenceFocus } = await import("./evidence/evidence-link");
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) };
  let focused = "";
  const find = (opener: string) => opener === "evidence-open-1" ? { focus() { focused = opener; } } as HTMLElement : null;
  assert.equal(restoreEvidenceFocus(find, storage), false);
  rememberEvidenceOpener("evidence-open-1", storage);
  assert.equal(restoreEvidenceFocus(find, storage), true);
  assert.equal(focused, "evidence-open-1");
  assert.equal(restoreEvidenceFocus(find, storage), false, "the opener is forgotten after use");
  rememberEvidenceOpener("evidence-open-gone", storage);
  assert.equal(restoreEvidenceFocus(find, storage), false);
});

// ---- Knowledge v2: review and undo in place on the subject page (slice 1.7) ----

const quoteOf = (over: Partial<import("@/lib/studio/knowledge-v2-review-policy").V2Quote> = {}) => ({
  id: "q1", quote: "Local models must fit a 16 GB Mac.", title: "Pasted text", authority: "internal" as const, anchored: true, href: null,
  position: "Pasted text, section 3", ...over,
});
const v2Base: import("@/lib/studio/knowledge-v2-review-policy").V2Change = {
  id: sourceId, kind: "revise", state: "pending", reason: "ask_first", automatic: false, undone: false, stale: false, topicId: id, headline: "Local models fit a 16 GB Mac.", topicName: "Hardware",
  before: "Local models must fit a 12 GB Mac.", after: "Local models must fit a 16 GB Mac.", linked: null, retiring: [],
  why: "The paste raises the memory limit.", quotes: [quoteOf()], restored: null, authority: "internal",
  createdAt: "2026-12-12T10:00:00.000Z", decidedAt: null,
};

const view = "./subjects/[subjectId]/v2-change-view";

/** Client parts that call the router or server actions. Each is mocked once, before the first import of the part. */
let mocked = false;
let searchQuery = "";
function mockClient() {
  if (mocked) return;
  mocked = true;
  mock.module("next/navigation", { namedExports: { useRouter: () => ({ push() {}, back() {}, replace() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(searchQuery),
    notFound: () => { throw new Error("NEXT_NOT_FOUND"); } } });
  mock.module("../../_components/knowledge-erasure-actions", { namedExports: {
    previewStudioErasure() {}, readStudioErasureStatus() {}, submitStudioErasure() {}, readStudioErasureBrowserEpoch() {},
  } });
  mock.module("./_review/actions", { namedExports: { openBulkBatch() {}, sealBulkBatch() {}, submitUpdateCommand() {}, alwaysApplyFromSource() {} } });
  mock.module("./_review/discussion-actions", { namedExports: { askKnowledge() {}, decideKnowledgeSetupProposal() {}, readKnowledgeAnswer() {}, readKnowledgeConversation() {}, readKnowledgeLearning() {}, readUpdateDiscussion() {}, startUpdateDiscussion() {} } });
  mock.module("./subjects/topic-structure-actions", { namedExports: {
    loadSplitStatements() {}, previewSubjectTopicChange() {}, submitSubjectTopicChange() {},
  } });
  mock.module("../library/transcript-correction-actions", { namedExports: { undoTranscriptCorrection() {} } });
  mock.module("./subjects/actions", { namedExports: { submitChangeCommand() {}, submitSubjectCommand() {}, submitReadingLevelCommand() {}, retryCascadeStep() {} } });
}

test("a waiting proposal reads as Form: context line, Before and After blocks, saved evidence, Keep and Skip", async () => {
  const { V2ChangeView } = await import(view);
  const html = renderToStaticMarkup(<V2ChangeView change={v2Base} subjectName="Platform" path={["Architecture"]} canDecide />);
  assert.match(html, /aria-label="Revision in Platform"/);
  assert.match(html, /data-testid="v2-context"[^>]*>Platform \/ Architecture · Proposed revision/);
  assert.match(html, /Waiting for you/);
  assert.match(html, /data-tone="before"[^>]*data-testid="v2-before"[^>]*><span[^>]*>– Before<\/span><p>[^]*<del>[^]*12[^]*<\/del>/);
  assert.match(html, /data-tone="after"[^>]*data-testid="v2-after"[^>]*><span[^>]*>\+ After<\/span><p>[^]*<ins>[^]*16[^]*<\/ins>/);
  assert.doesNotMatch(html.match(/data-testid="v2-before"[^]*?data-testid="v2-after"/)?.[0] ?? "", /<ins>/);
  assert.match(html, /The paste raises the memory limit/);
  assert.match(html, /<h3>Saved evidence<\/h3>/);
  assert.match(html, /<blockquote[^>]*>Local models must fit a 16 GB Mac\./);
  assert.match(html, /Pasted text, section 3/);
  assert.match(html, /<button[^>]*aria-keyshortcuts="K"[^>]*>Keep <kbd[^>]*>K<\/kbd><\/button>/);
  assert.match(html, /<button[^>]*aria-keyshortcuts="S"[^>]*>Skip <kbd[^>]*>S<\/kbd><\/button>/);
  assert.doesNotMatch(html, /Undo/);
  // Edit and Discuss with AI have no v2 command, so they are not offered.
  assert.doesNotMatch(html, />Edit|Discuss with AI/);
});

test("a saved quote opens the saved evidence viewer; a change without a saved quote says so", async () => {
  const { V2ChangeView } = await import(view);
  const href = `/studio/knowledge/evidence/${statementId}/2/${evidenceId}`;
  const withLink = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform"
    change={{ ...v2Base, quotes: [quoteOf({ href, position: "Exact saved position" })] }} />);
  assert.match(withLink, new RegExp(`href="${href}"[^>]*>Open saved position`));
  const none = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, quotes: [] }} />);
  assert.match(none, /No quote was saved with this change/);
});

test("a stale proposal explains itself, turns Keep off and leaves Skip available", async () => {
  const { V2ChangeView } = await import(view);
  const html = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, stale: true }} />);
  assert.match(html, /data-testid="v2-stale"[^>]*>[^]*changed after the proposal was written/);
  assert.match(html, /Out of date/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Keep /);
  assert.match(html, /<button\b(?![^>]*\sdisabled(?:=|\s|>))[^>]*>Skip /);
  // The answer to a Keep that raced a newer change is shown in place, and the page is told to refresh.
  const answered = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, stale: true }}
    feedback={{ tone: "refresh", refresh: true, message: "This takeaway changed after the proposal was written. Nothing was saved. The current text is shown." }} />);
  assert.match(answered, /role="status" data-tone="refresh"[^>]*>[^]*Nothing was saved/);
});

test("every answer of Keep, Skip and Undo shows its own sentence in place", async () => {
  const { V2ChangeView } = await import(view);
  const { describeV2Outcome } = await import("@/lib/studio/knowledge-v2-review-policy");
  const cases = [
    ["keep", { outcome: "applied" as const }, /Saved\./, "done"], ["keep", { outcome: "applied" as const, replayed: true }, /Already saved/, "done"],
    ["skip", { outcome: "dismissed" as const }, /Skipped\./, "done"], ["undo", { outcome: "undone" as const }, /Undone\. The earlier text and quotes are back/, "done"],
    ["undo", { outcome: "already_undone" as const }, /already undone/, "info"], ["keep", { outcome: "stale" as const }, /Nothing was saved/, "refresh"],
    ["undo", { outcome: "stale" as const }, /cannot be undone safely/, "refresh"], ["keep", { outcome: "pending" as const, reason: "conflict" }, /Two sources disagree/, "info"],
    ["keep", { outcome: "pending" as const }, /still waits for your decision/, "info"], ["keep", null, /could not be confirmed/, "info"],
  ] as const;
  for (const [action, outcome, message, tone] of cases) {
    const feedback = describeV2Outcome(action, outcome);
    assert.equal(feedback.tone, tone);
    const html = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={v2Base} feedback={feedback} />);
    assert.match(html, new RegExp(`role="status" data-tone="${tone}"[^>]*>[^]*`) );
    assert.match(html.match(/role="status" data-tone[^]*?<\/p>/)?.[0] ?? "", message);
  }
  // Saved or skipped: the decision buttons are gone. An error shows as an alert and the buttons stay.
  const saved = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={v2Base} feedback={describeV2Outcome("keep", { outcome: "applied" })} />);
  assert.doesNotMatch(saved, />Keep |>Skip /);
  const failed = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={v2Base} error="The save failed." />);
  assert.match(failed, /role="alert"[^>]*>The save failed\./);
  assert.match(failed, />Keep /);
});

test("a conflict waits for a decision and a viewer without decision rights cannot Keep or Skip", async () => {
  const { V2ChangeView } = await import(view);
  const conflict = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, reason: "conflict" }} />);
  assert.match(conflict, /Conflict in Platform/);
  assert.match(conflict, /Two sources disagree/);
  assert.match(conflict, /Keep proposed fact/);
  assert.match(conflict, /Keep current fact/);
  const viewer = renderToStaticMarkup(<V2ChangeView canDecide={false} subjectName="Platform" change={v2Base} />);
  assert.match(viewer, /An owner or admin can review this change/);
  assert.doesNotMatch(viewer, />Keep|>Skip/);
});

test("an automatic change offers Undo; its confirmation says what comes back", async () => {
  const { V2ChangeView, undoConfirmCopy } = await import(view);
  const applied = { ...v2Base, state: "applied" as const, reason: null, automatic: true, decidedAt: "2026-12-12T10:00:01.000Z" };
  const html = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={applied} />);
  assert.match(html, /Applied automatically/);
  assert.match(html, /Revision applied/);
  assert.match(html, /<button[^>]*>[^]*Undo<\/button>/);
  assert.doesNotMatch(html, />Keep |>Skip /);
  assert.match(undoConfirmCopy({ kind: "revise" }), /earlier text and quotes/);
  assert.match(undoConfirmCopy({ kind: "add" }), /Nothing is deleted/);
  const blocked = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...applied, stale: true }} />);
  assert.match(blocked, /<button[^>]*disabled=""[^>]*>[^]*Undo<\/button>/);
  assert.match(blocked, /data-testid="v2-undo-reason"[^>]*>A takeaway has changed since this change/);
  // The Undo confirmation is an AlertDialog; it renders in a portal and opens only when asked.
  assert.doesNotMatch(html, /Undo this change\?/);
});

test("after Undo the restored text and its quotes show in place and Undo is gone", async () => {
  const { V2ChangeView } = await import(view);
  const undone = { ...v2Base, state: "applied" as const, reason: null, automatic: true, undone: true,
    restored: { text: "Local models must fit a 12 GB Mac.", quotes: [quoteOf({ id: "q0", quote: "Baseline quote 4", title: "Pasted notes", position: "Exact saved position" })] } };
  const html = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={undone}
    feedback={{ tone: "done", refresh: true, message: "Undone. The earlier text and quotes are back." }} />);
  assert.match(html, /Revision in Platform \(undone\)/);
  assert.match(html, /Revision undone/);
  assert.match(html, /data-testid="v2-restored"[^>]*>[^]*Restored by undo[^]*12 GB Mac[^]*<blockquote[^>]*>Baseline quote 4/);
  assert.match(html, /role="status"[^>]*>[^]*Undone\./);
  assert.doesNotMatch(html, /<button[^>]*>[^<]*(<svg[^>]*>[^]*?<\/svg>)?Undo<\/button>/);
});

test("an add, a merge and a link each read as what they do", async () => {
  const { V2ChangeView } = await import(view);
  const add = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, kind: "add", before: null }} />);
  assert.match(add, /New takeaway in Platform/);
  assert.match(add, /data-tone="after"[^]*16 GB/);
  assert.doesNotMatch(add, /– Before/);
  const merge = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, kind: "merge", retiring: ["Estio is built with Next.js."] }} />);
  assert.match(merge, /Takeaways replaced by this merge[^]*Estio is built with Next\.js/);
  const link = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, kind: "link", before: "CRM", after: null, linked: "Studio" }} />);
  assert.match(link, /data-testid="v2-link"[^>]*>[^]*CRM[^]*Links to[^]*Studio/);
});

test("the review shows the statement's real headline and its topic, not a generic line", async () => {
  const { V2ChangeView } = await import(view);
  const real = renderToStaticMarkup(<V2ChangeView change={v2Base} subjectName="Platform" canDecide />);
  assert.match(real, /<h2 class="kf-change-title">Local models fit a 16 GB Mac\.<\/h2>/);
  assert.match(real, /Platform \/ Hardware · Proposed revision/);
  assert.doesNotMatch(real, /A takeaway changes/);
  const none = renderToStaticMarkup(<V2ChangeView change={{ ...v2Base, headline: null, topicName: null }} subjectName="Platform" canDecide />);
  assert.match(none, /<h2 class="kf-change-title">A takeaway changes<\/h2>/);
});

test("the review controls are real buttons that wrap on a 390px screen and keep keyboard order", async () => {
  const { V2ChangeView } = await import(view);
  const html = renderToStaticMarkup(<V2ChangeView change={v2Base} subjectName="Platform" canDecide />);
  // Evidence comes after the blocks, then Keep and Skip are native buttons in document order, with no positive tab order.
  assert.ok(html.indexOf("v2-before") < html.indexOf("v2-after") && html.indexOf("v2-after") < html.indexOf("<blockquote")
    && html.indexOf("<blockquote") < html.indexOf(">Keep ") && html.indexOf(">Keep ") < html.indexOf(">Skip "));
  assert.doesNotMatch(html, /tabindex="[1-9]/);
  assert.match(html, /<section[^>]*id="knowledge-update-[^"]+"[^>]*tabindex="-1"[^>]*aria-label="Revision in Platform"/);
  // Rows wrap and long text breaks, so nothing scrolls sideways at 390px.
  assert.match(html, /kf-actions/);
  assert.match(html, /break-words/);
  assert.doesNotMatch(html, /overflow-x-(scroll|auto)/);
});

// ---- Form: tokens, subject page pieces, review bar ----

test("Knowledge reads the app-wide Form tokens (light and dark), declares none itself, and keeps reduced motion", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./knowledge-form.css", import.meta.url), "utf8");
  const tokens = readFileSync(new URL("../../../../../components/form/tokens.css", import.meta.url), "utf8");
  for (const token of ["--form-canvas", "--form-ink", "--form-accent", "--form-radius-pill", "--form-text-h1", "--form-ease", "--form-duration"]) assert.match(tokens, new RegExp(`${token}:`));
  assert.match(tokens, /\.dark,\s*\.form-dark \{[^}]*--form-canvas: #08090b/);
  assert.doesNotMatch(css, /^\s*--form-[\w-]+:/m);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(css, /@import|url\(|@font-face|googleapis/);
  // Every rule belongs to the Form scope or a kf- class, so no other Studio or CRM screen changes.
  const outside = css.replace(/\/\*[^]*?\*\//g, "").replace(/\([^()]*\)/g, "").replace(/@(media|container)[^{]*\{/g, "").split("}").flatMap(rule => rule.split("{")[0].split(",").map(sel => sel.trim()))
    .filter(sel => sel && !/^@/.test(sel) && !/\.knowledge-form|\.kf-|^\.dark \.knowledge-form|^(to|from|\d+%)$/.test(sel));
  assert.deepEqual(outside, []);
  const config = readFileSync(new URL("../../../../../tailwind.config.ts", import.meta.url), "utf8");
  assert.match(config, /var\(--form-canvas\)/);
});

test("the subject header shows breadcrumb and only the tabs that have something behind them", async () => {
  const { SubjectCrumbs, SubjectTabs } = await import("./subjects/[subjectId]/subject-header");
  const crumbs = renderToStaticMarkup(<SubjectCrumbs subjectName="Estio" subjectHref="/s" />);
  assert.match(crumbs, /href="\/studio"[^>]*>Studio<\/a>[^]*href="\/studio\/knowledge"[^>]*>Knowledge<\/a>[^]*<span[^>]*aria-current="page">Estio<\/span>/);
  const topic = renderToStaticMarkup(<SubjectCrumbs subjectName="Estio" subjectHref="/s" topicName="Locations" />);
  assert.match(topic, /<a[^>]*href="\/s"[^>]*>Estio<\/a>[^]*aria-current="page">Locations/);
  const tabs = renderToStaticMarkup(<SubjectTabs tabs={[
    { key: "review", label: "Review", href: "/r", count: 6, current: true }, { key: "sources", label: "Sources", href: "/x" },
  ]} more={<a href="/m">Subject settings</a>} />);
  assert.match(tabs, /aria-current="page"[^>]*>Review<span[^>]*>·<\/span><span class="studio-count">6<\/span>/);
  assert.match(tabs, />Sources</);
  assert.doesNotMatch(tabs, /Publish|History/);
  // The ··· disclosure is a real button that starts closed.
  assert.match(tabs, /<button[^>]*aria-expanded="false"[^>]*aria-label="More"/);
  assert.match(tabs, /class="kf-more-panel" hidden=""/);
  assert.match(tabs, />Subject settings<\/a>/);
  const bare = renderToStaticMarkup(<SubjectTabs tabs={[{ key: "sources", label: "Sources", href: "/x" }]} />);
  assert.doesNotMatch(bare, /aria-label="More"|Review/);
});

test("the Subject settings heading names the subject and links to the two parent scopes", async () => {
  const { SubjectSettingsHeading } = await import("./subjects/[subjectId]/settings/subject-settings-heading");
  const html = renderToStaticMarkup(<SubjectSettingsHeading subjectId={id} subjectName="Platform research" />);
  assert.match(html, /href="\/studio\/knowledge"[^>]*>Knowledge<\/a>/);
  assert.match(html, new RegExp(`href="/studio/knowledge/subjects/${id}"[^>]*>Platform research</a>`));
  assert.match(html, /aria-current="page">Subject settings<\/span>/);
  assert.match(html, /<h1[^>]*>Subject settings<\/h1><p[^>]*>Platform research<\/p>/);
  assert.match(html, /href="\/settings\/knowledge\?from=studio"[^>]*>Knowledge settings<\/a>/);
});

test("the rail marks the topic a change waits in", async () => {
  mockClient();
  const { TopicTree } = await import("./subjects/[subjectId]/topic-tree");
  const node = (nodeId: string, name: string, parent: string | null, children: unknown[] = []) => ({ id: nodeId, name, parent_id: parent, depth: parent ? 1 : 0, kind: "page", group: "Studio", route: null, children });
  const tree = node(id, "Platform", null, [node(sourceId, "Knowledge", id)]) as never;
  const html = renderToStaticMarkup(<TopicTree locationId="loc" tree={tree} selected={sourceId} marked={sourceId} editable={false} />);
  assert.match(html, /aria-current="page"[^>]*>(<svg[^>]*>[^]*?<\/svg>)?<span[^>]*>Knowledge<\/span><span class="kf-dot"[^>]*><\/span><span class="sr-only"> \(a change waits here\)/);
  assert.doesNotMatch(renderToStaticMarkup(<TopicTree locationId="loc" tree={tree} selected={sourceId} editable={false} />), /kf-dot/);
});

test("the review bar shows the position, Prev and Next with their keys, and a close link; the last one has no Next", async () => {
  mockClient();
  const { UpdateToolbar } = await import("./subjects/[subjectId]/update-review");
  const html = renderToStaticMarkup(<UpdateToolbar locationId="loc" exit="/s" previous="/p" next="/n" position={3} total={12} history={false} />);
  assert.match(html, /role="status"[^>]*>Review 3 of 12</);
  assert.match(html, /aria-keyshortcuts="\[ ArrowLeft"[^>]*href="\/p"[^>]*>(<svg[^>]*>[^]*?<\/svg>)?Prev</);
  assert.match(html, /aria-keyshortcuts="\] ArrowRight"[^>]*href="\/n"[^>]*>Next/);
  assert.match(html, /aria-label="Close review"[^>]*href="\/s"|href="\/s"[^>]*aria-label="Close review"/);
  const last = renderToStaticMarkup(<UpdateToolbar locationId="loc" exit="/s" previous="/p" position={12} total={12} history={false} />);
  assert.match(last, /<button[^>]*disabled=""[^>]*aria-label="Next update"/);
  assert.match(renderToStaticMarkup(<UpdateToolbar locationId="loc" exit="/s" position={0} total={0} history={false} />), /Nothing waits for review/);
  assert.match(renderToStaticMarkup(<UpdateToolbar locationId="loc" exit="/s" previous="/p" position={2} total={5} history />), /Change 2 of 5/);
  const unavailable = renderToStaticMarkup(<UpdateToolbar locationId="loc" exit="/s" position={0} total={205} history={false} unavailable />);
  assert.match(unavailable, /205 waiting for review/);
  assert.doesNotMatch(unavailable, /href="[^"]+"[^>]*aria-label="Next update"/);
  assert.match(renderToStaticMarkup(<UpdateToolbar locationId="loc" exit="/s" position={0} total={205} history savedDecision />), /Saved change/);
});

type SubjectOutlineProps = Parameters<typeof import("./subjects/[subjectId]/subject-outline").SubjectOutline>[0];
const outlineProps = (over: Record<string, unknown> = {}) => ({
  locationId: "loc", canDecide: true, subjectId: id, subjectName: "Estio", initialCascades: [], all: false, overviewId: id,
  headline: "One account connects each team to its own contacts.", overviewBullets: [], overviewSummary: undefined, topics: [] as unknown[],
  topicPaths: { [id]: [] }, ...over,
}) as SubjectOutlineProps;
const sections = [
  { id: "t1", topicId: id, topicLabel: "Locations", text: "One account can access several Locations.", headline: "One account can access several Locations.",
    bullets: ["**Shared account** — Switch businesses without signing in again."], href: "/studio/knowledge/t1#citations", pendingUpdateId: "u1" },
  { id: "t2", topicId: sourceId, topicLabel: "Conversations", text: "WhatsApp replies appear in the timeline.", headline: "WhatsApp replies appear in the timeline.", bullets: [] },
];
const rootTopic = (over: Record<string, unknown> = {}) => ({ id, name: "Estio", href: "/s", bullets: [], sections, ...over });

test("review exposes editing and discussion alongside the prepared levels", async () => {
  mockClient();
  const { V2ChangeView } = await import("./subjects/[subjectId]/v2-change-view");
  const change = { ...v2Base, levels: { headline: "Prepared headline", bullets: ["Prepared bullet."] } };
  const html = renderToStaticMarkup(<V2ChangeView change={change} subjectName="Platform" canDecide onEdit={() => {}} onDiscuss={() => {}} />);
  assert.match(html, /aria-keyshortcuts="E"[^>]*>Edit/);
  assert.match(html, />Discuss with AI<\/button>/);
  assert.match(html, /Reading levels[\s\S]*Prepared headline[\s\S]*Prepared bullet/);
  const applied = renderToStaticMarkup(<V2ChangeView change={{ ...change, state: "applied", edited: true, reason: null }}
    subjectName="Platform" canDecide />);
  assert.match(applied, /Edited and kept/);
  assert.match(applied, />Undo<\/button>/);
});

test("Statement bullets open exact saved revisions while overview and topic bullets open Statements", async () => {
  mockClient();
  const { SubjectOutline } = await import("./subjects/[subjectId]/subject-outline");
  const overviewBullet = { text: "Overview citation.", citations: [statementId] };
  const legacyStatement = `/studio/knowledge/${id}#citations`;
  const viewer = `/studio/knowledge/evidence/${statementId}/2/${evidenceId}`;
  const saved = {
    ...sections[0], id: statementId, href: `/studio/knowledge/${statementId}#citations`,
    bullets: [
      { text: "Saved position.", citations: [sourceId, evidenceId, id] },
      "Legacy wording.",
      { text: "Repeated position.", citations: [evidenceId] },
    ],
    bulletCitations: { [evidenceId]: { kind: "evidence", href: viewer }, [id]: { kind: "statement", href: legacyStatement } },
  };
  const outline = rootTopic({ sections: [saved], bullets: [overviewBullet] });
  const html = renderToStaticMarkup(<SubjectOutline {...outlineProps({ topics: [outline], overviewBullets: [overviewBullet] })} />);
  const chips = [...html.matchAll(/<a [^>]*knowledge-bullet-citation[^>]*>/g)].map(match => match[0]);
  const savedChips = chips.filter(chip => chip.includes(`href="${viewer}"`));
  assert.equal(savedChips.length, 2, "both bullets link to the same saved revision");
  assert.ok(savedChips.every(chip => /aria-label="Open saved evidence 2"/.test(chip)));
  assert.equal(new Set(savedChips.map(chip => chip.match(/ id="([^"]+)"/)?.[1])).size, 2);
  assert.ok(chips.some(chip => chip.includes(`href="/studio/knowledge/${statementId}#citations"`)));
  assert.ok(chips.some(chip => chip.includes(`href="${legacyStatement}"`) && chip.includes('aria-label="Takeaway 3"')));
  assert.doesNotMatch(html, new RegExp(`/studio/knowledge/(?:${evidenceId}|${sourceId})#citations`));
  assert.match(html, /Legacy wording/);
  assert.ok(html.includes(`href="/studio/knowledge/${statementId}#review-history"`));
  const topicHtml = renderToStaticMarkup(<SubjectOutline {...outlineProps({ topics: [outline], overviewId: undefined })} />);
  assert.ok(topicHtml.includes(`href="/studio/knowledge/${statementId}#citations"`));
});

test("a populated subject page shows title, lead, artwork slot, statement count, levels and statements with topic labels", async () => {
  mockClient();
  const { SubjectOutline } = await import("./subjects/[subjectId]/subject-outline");
  const html = renderToStaticMarkup(<SubjectOutline {...outlineProps({ topics: [rootTopic()] })} />);
  assert.match(html, /<h1 tabindex="-1">Estio<\/h1>/);
  assert.match(html, /class="kf-lead">One account connects/);
  assert.match(html, /class="kf-art" data-size="header" data-family="[a-z]+" aria-hidden="true"/);
  assert.match(html, />2 statements</);
  assert.match(html, /role="group" aria-label="Reading level"[^]*Headlines[^]*Bullets[^]*Full text/);
  assert.match(html, /aria-pressed="true"[^>]*aria-keyshortcuts="2">Bullets/);
  assert.match(html, /class="kf-topic-label">Locations<[^]*class="kf-headline"><span>One account can access several Locations\./);
  assert.match(html, /<strong>Shared account<\/strong>/);
  assert.match(html, /href="\/studio\/knowledge\/t1#review-history"[^>]*>History/);
  assert.match(html, /aria-pressed="false">Full text<\/button>/);
  assert.match(html, /Review update/);
  // The Form review bar and the legacy toolbar do not show on the reading page.
  assert.doesNotMatch(html, /kf-reviewbar|Expand all/);
});

test("an empty subject says so, in the same place, without a statement control", async () => {
  mockClient();
  const { SubjectOutline } = await import("./subjects/[subjectId]/subject-outline");
  const html = renderToStaticMarkup(<SubjectOutline {...outlineProps({ headline: undefined, topics: [rootTopic({ sections: [] })] })} />);
  assert.match(html, /<h1 tabindex="-1">Estio<\/h1>/);
  assert.match(html, /No overview yet/);
  assert.match(html, /No takeaways here yet/);
  assert.doesNotMatch(html, /aria-label="Reading level"/);
  assert.match(renderToStaticMarkup(<SubjectOutline {...outlineProps({ emptyFilter: "Decisions", topics: [rootTopic({ sections: [] })] })} />), /No takeaways in Decisions/);
});

test("the review replaces the reading page: bar, the change in place, nothing else", async () => {
  mockClient();
  const { SubjectOutline } = await import("./subjects/[subjectId]/subject-outline");
  const detail = { v2: v2Base, update: { id: sourceId, topicId: id, path: [] }, subjectId: id, subjectName: "Estio", card: null };
  const html = renderToStaticMarkup(<SubjectOutline {...outlineProps({ reviewing: true, reviewDetail: detail, topics: [rootTopic()],
    updatesToolbar: <div className="kf-reviewbar">bar</div> })} />);
  assert.ok(html.indexOf("kf-reviewbar") < html.indexOf("v2-context"));
  assert.match(html, /Estio \/ Proposed|Estio · Proposed revision/);
  assert.doesNotMatch(html, /<h1>|kf-statements|aria-label="Reading level"/);
  const none = renderToStaticMarkup(<SubjectOutline {...outlineProps({ reviewing: true, reviewDetail: null, topics: [rootTopic()], updatesToolbar: <div className="kf-reviewbar">bar</div> })} />);
  assert.match(none, /Nothing waits for review/);
});

test("Form styles carry dark mode through the dark class and keep keyboard focus visible", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./knowledge-form.css", import.meta.url), "utf8");
  assert.match(readFileSync(new URL("../../../../../components/form/tokens.css", import.meta.url), "utf8"), /\.dark,\s*\.form-dark \{[^}]*--form-ink: #f7f8fb/);
  assert.match(css, /\.knowledge-form :focus-visible \{ outline: 3px solid var\(--form-accent\)/);
  const page = readFileSync(new URL("./subjects/[subjectId]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /className="studio-visual knowledge-subject knowledge-form"/);
});

test("the setup review shows a nested outline and one acceptance separate from source review", async () => {
  mockClient();
  const { SetupProposalCard } = await import("./subjects/[subjectId]/knowledge-ask");
  const html = renderToStaticMarkup(<SetupProposalCard locationId="fixture" subjectId={id} onDone={() => {}}
    proposal={{ id, status: "ready", goal: "Teach orchard care", reason: "Growers need practical methods.", lenses: ["how_to"],
      outline: [{ name: "Planting and soil", parentIndex: null }, { name: "Irrigation", parentIndex: 0 }] }} />);
  assert.match(html, /aria-label="Proposed subject setup"/);
  assert.match(html, /Teach orchard care/);
  assert.match(html, /Planting and soil<ul[^>]*><li>Irrigation<\/li>/);
  assert.equal(html.match(/Accept setup/g)?.length, 1);
  assert.match(html, /settings">Review suggested sources/);
});


test("Subject settings shows the subject learning mode and restricts editing", () => {
  const save = async () => ({ mode: "auto" as const });
  const automatic = renderToStaticMarkup(<SubjectLearningMode mode="auto" save={save} />);
  const ask = renderToStaticMarkup(<SubjectLearningMode mode="ask" save={save} />);
  assert.match(automatic, /<option value="auto" selected="">Automatic \(default\)<\/option>/);
  assert.match(ask, /<option value="ask" selected="">Ask first<\/option>/);
  assert.match(ask, /name="learningMode"/);
  assert.match(ask, /<button type="submit"[^>]*>Save learning mode<\/button>/);
  const project = renderToStaticMarkup(<SubjectLearningMode mode="auto" save={save}
    projects={[{ id: sourceId, label: "Orchard · main", mode: "inherit", save }]} />);
  assert.match(project, /Orchard · main/);
  assert.match(project, /<option value="inherit" selected="">Use subject default<\/option>/);
  const readOnly = renderToStaticMarkup(<SubjectLearningMode mode="ask" />);
  assert.match(readOnly, />Ask first<\/p>/);
  assert.doesNotMatch(readOnly, /<form|<select/);
});

test("reading level helpers: the level lives in the URL and defaults by page", async () => {
  const { readingLevelParam, effectiveReadingLevel, withReadingLevel, subjectHref } = await import("@/lib/studio/knowledge-screens-presenter");
  assert.equal(readingLevelParam("3"), 3);
  assert.equal(readingLevelParam("9"), undefined);
  assert.equal(readingLevelParam(null), undefined);
  assert.equal(effectiveReadingLevel(undefined, true), 1);
  assert.equal(effectiveReadingLevel(undefined, false), 2);
  assert.equal(effectiveReadingLevel(3, true), 3);
  assert.equal(withReadingLevel("/s", undefined), "/s");
  assert.equal(withReadingLevel("/s", 3), "/s?level=3");
  const href = withReadingLevel(subjectHref("sub", "top", undefined, 2, "decisions"), 1);
  const query = new URL(href, "https://x.test").searchParams;
  assert.deepEqual([query.get("topic"), query.get("category"), query.get("page"), query.get("level")], ["top", "decisions", "2", "1"]);
});

test("category chips filter, clear, and keep the topic and the reading level", async () => {
  mockClient();
  const { CategoryChips } = await import("./subjects/[subjectId]/category-chips");
  const { ReadingLevelProvider } = await import("./subjects/[subjectId]/reading-level");
  const withLevel = (node: React.ReactNode) => renderToStaticMarkup(<ReadingLevelProvider>{node}</ReadingLevelProvider>);
  const categories = [{ key: "decisions", label: "Decisions", count: 4 }, { key: "rules", label: "Rules", count: 2 }];
  searchQuery = "level=3";
  const open = withLevel(<CategoryChips subjectId={id} topic={sourceId} categories={categories} />);
  assert.match(open, /aria-label="Takeaway categories"/);
  assert.match(open, /aria-current="true"[^>]*>All</);
  assert.match(open, /href="[^"]*category=decisions[^"]*"[^>]*>Decisions <span>4<\/span>/);
  assert.match(open, /level=3/);
  assert.doesNotMatch(open, /Clear/);
  const picked = withLevel(<CategoryChips subjectId={id} topic={sourceId} categories={categories} selected="decisions" />);
  assert.match(picked, /aria-label="Clear Decisions filter, 4 takeaways"/);
  const clear = picked.match(/<a[^>]*aria-label="Clear Decisions filter[^>]*>/)?.[0] ?? "";
  assert.doesNotMatch(clear, /category=/);
  assert.match(clear, /topic=/);
  assert.match(clear, /level=3/);
  // A category the branch no longer has offers a way out. One category alone offers no filter.
  const gone = withLevel(<CategoryChips subjectId={id} topic={sourceId} categories={categories} selected="old" />);
  assert.match(gone, /Clear filter/);
  assert.equal(withLevel(<CategoryChips subjectId={id} topic={sourceId} categories={[categories[0]]} />), "");
  searchQuery = "";
});

test("the rail keeps a category only for topics that hold it, carries the level, and the phone strip matches", async () => {
  mockClient();
  const { TopicTree } = await import("./subjects/[subjectId]/topic-tree");
  const { ReadingLevelProvider } = await import("./subjects/[subjectId]/reading-level");
  const node = (nodeId: string, name: string, parent: string | null, children: unknown[] = []) => ({ id: nodeId, name, parent_id: parent, depth: parent ? 1 : 0, kind: "page", group: "Studio", route: null, children });
  const tree = node(id, "Platform", null, [node(sourceId, "Knowledge", id), node("33333333-3333-4333-8333-333333333333", "Billing", id)]) as never;
  searchQuery = "level=1";
  const html = renderToStaticMarkup(<ReadingLevelProvider><TopicTree locationId="loc" tree={tree} selected={id} editable={false} category="decisions" categoryTopics={[id, sourceId]} /></ReadingLevelProvider>);
  const links = [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>/g)].map(match => match[1].replace(/&amp;/g, "&"));
  const withCategory = links.filter(href => href.includes("category=decisions"));
  assert.ok(withCategory.some(href => href.includes(`topic=${sourceId}`)));
  assert.ok(!links.some(href => href.includes("33333333") && href.includes("category=")));
  assert.ok(links.filter(href => href.includes("topic=") || href.includes("level")).every(href => href.includes("level=1")));
  assert.ok(links.every(href => !/page=[1-9]/.test(href)));
  assert.match(html, /class="knowledge-rail-strip"/);
  assert.match(html, /aria-label="Topic shortcuts"/);
  searchQuery = "";
});

test("the subject outline follows the URL reading level and its topic label links open the topic", async () => {
  mockClient();
  const { SubjectOutline } = await import("./subjects/[subjectId]/subject-outline");
  const { ReadingLevelProvider } = await import("./subjects/[subjectId]/reading-level");
  const scoped = rootTopic({ sections: [{ ...sections[0], freshness: { state: "due", effectiveFrom: "2025-03-01", effectiveUntil: null,
    confirmedAt: "2025-04-04T12:00:00Z", refreshAfter: "2025-04-11T12:00:00Z" } }, sections[1]] });
  const render = () => renderToStaticMarkup(<ReadingLevelProvider><SubjectOutline {...outlineProps({ all: true,
    topicHrefs: { [id]: "/studio/knowledge/subjects/x?topic=a" }, topics: [scoped] })} /></ReadingLevelProvider>);
  const headlines = render();
  assert.match(headlines, /aria-pressed="true"[^>]*aria-keyshortcuts="1">Headlines/);
  assert.match(headlines, /Review due/);
  assert.doesNotMatch(headlines, /Last confirmed/);
  searchQuery = "level=3";
  const full = render();
  assert.match(full, /aria-pressed="true"[^>]*aria-keyshortcuts="3">Full text/);
  assert.match(full, /Effective from[^]*dateTime="2025-03-01"/);
  assert.match(full, /Last confirmed[^]*dateTime="2025-04-04T12:00:00Z"/);
  assert.match(full, /Review due[^]*dateTime="2025-04-11T12:00:00Z"/);
  assert.match(full, /<a[^>]*href="\/studio\/knowledge\/subjects\/x\?topic=a&amp;level=3"[^>]*kf-topic-label|kf-topic-label[^>]*href="\/studio\/knowledge\/subjects\/x\?topic=a&amp;level=3"/);
  searchQuery = "";
});

test("pagination links keep the level and every control is a real link or button", async () => {
  mockClient();
  const { KnowledgePagination } = await import("./screen-ui");
  const { LevelLink, ReadingLevelProvider } = await import("./subjects/[subjectId]/reading-level");
  searchQuery = "level=2";
  const html = renderToStaticMarkup(<ReadingLevelProvider><KnowledgePagination link={LevelLink} page={1} hasNext href={page => `/s?page=${page}`} /></ReadingLevelProvider>);
  assert.match(html, /href="\/s\?page=0&amp;level=2"/);
  assert.match(html, /href="\/s\?page=2&amp;level=2"[^>]*>Next/);
  assert.equal(renderToStaticMarkup(<KnowledgePagination link={LevelLink} page={0} hasNext={false} href={page => `/s?page=${page}`} />), "");
  searchQuery = "";
});

test("Ask AI opens exact revision evidence and renders supported, partial, missing and queued results", async () => {
  mockClient();
  const { KnowledgeAnswerCard } = await import("./subjects/[subjectId]/knowledge-ask");
  const turn = {
    id: statementId, scope: "all" as const, topicId: null, question: "How long?", status: "done" as const,
    outcome: "known" as const, claims: [{ statementId, evidenceId, revision: 1, text: "Archives remain for 14 days." }],
  };
  const known = renderToStaticMarkup(<KnowledgeAnswerCard turn={turn} />);
  assert.match(known, />Known</);
  assert.match(known, new RegExp(`href="/studio/knowledge/evidence/${statementId}/1/${evidenceId}"`));
  assert.match(known, /aria-label="Open saved evidence 1"/);
  const uncertain = renderToStaticMarkup(<KnowledgeAnswerCard turn={{ ...turn, outcome: "uncertain" }} learn={() => {}} />);
  assert.match(uncertain, />Uncertain</);
  assert.match(uncertain, />Learn from a source</);
  const partial = renderToStaticMarkup(<KnowledgeAnswerCard turn={{ ...turn, outcome: "uncertain", missing: "the late fee" }} />);
  assert.match(partial, /Missing evidence for <q>the late fee<\/q>/);
  assert.doesNotMatch(partial, /Available evidence is incomplete/);
  const disputed = renderToStaticMarkup(<KnowledgeAnswerCard turn={{ ...turn, outcome: "uncertain",
    disputes: [{ id: evidenceId, quotes: ["A newsletter reports 21 days."] }],
  }} />);
  assert.match(disputed, /Accepted evidence[\s\S]*14 days[\s\S]*Disputed evidence[\s\S]*A newsletter reports 21 days/);
  assert.doesNotMatch(known, /21 days|Disputed evidence/);
  const unknown = renderToStaticMarkup(<KnowledgeAnswerCard turn={{ ...turn, claims: [], outcome: "unknown" }} />);
  assert.match(unknown, />Unknown</);
  assert.doesNotMatch(unknown, /Open saved evidence/);
  const waiting = renderToStaticMarkup(<KnowledgeAnswerCard turn={{ ...turn, claims: [], status: "queued", outcome: null }} />);
  assert.match(waiting, /role="status">Waiting for your paired Mac. Your question is saved./);
  const failed = renderToStaticMarkup(<KnowledgeAnswerCard turn={{ ...turn, claims: [], status: "failed", outcome: null }} />);
  assert.match(failed, /role="status">Ask AI stopped./);
});

test("Discuss labels complete proposal evidence and preserves genuine uncertainty", async () => {
  mockClient();
  const { KnowledgeAnswerCard } = await import("./subjects/[subjectId]/knowledge-ask");
  const proposal = "The ceramics workshop proposes firing cups on Mondays.";
  const turn = {
    id: statementId, scope: "subject" as const, topicId: null, status: "done" as const, discussionId: id,
    question: "Which passage gives the proposed firing day?",
    outcome: "known" as const, claims: [], discussionQuotes: [proposal],
  };
  const supported = renderToStaticMarkup(<KnowledgeAnswerCard turn={turn} />);
  assert.match(supported, />Known</);
  assert.match(supported, /Proposal evidence[\s\S]*firing cups on Mondays/);
  assert.doesNotMatch(supported, /Accepted evidence|incomplete or conflicts/);
  const policy = renderToStaticMarkup(<KnowledgeAnswerCard turn={{
    ...turn, question: "Which day is approved for firing cups?", outcome: "uncertain",
  }} />);
  assert.match(policy, />Uncertain</);
  assert.match(policy, /Available evidence is incomplete or conflicts/);
  assert.match(policy, /Proposal evidence[\s\S]*firing cups on Mondays/);
  assert.doesNotMatch(policy, /Accepted evidence|>Known</);
});

test("Ask AI has a labelled scope and composer with opt-in all-subjects search", async () => {
  mockClient();
  const { KnowledgeAsk } = await import("./subjects/[subjectId]/knowledge-ask");
  const { StudioTenantProvider } = await import("../../_components/studio-tenant-context");
  const html = renderToStaticMarkup(<StudioTenantProvider locationId="kb-test">
    <KnowledgeAsk locationId="kb-test" subjectId={statementId} setup={null} />
  </StudioTenantProvider>);
  assert.match(html, /<label for="[^"]+">Search scope<\/label><select/);
  assert.match(html, /<option value="subject" selected="">This subject<\/option>/);
  assert.match(html, /<option value="all">All subjects<\/option>/);
  assert.match(html, /<label[^>]*>Question for Ask AI<\/label><textarea/);
  assert.match(html, /<button[^>]*type="submit"[^>]*disabled="">Send<\/button>/);
  assert.ok(html.indexOf("data-assistant-options") > html.indexOf("data-assistant-field"));
  assert.ok(html.indexOf("Search scope") > html.indexOf("data-assistant-options"));
  const restricted = renderToStaticMarkup(<StudioTenantProvider locationId="kb-test">
    <KnowledgeAsk locationId="kb-test" subjectId={statementId} setup={null} canLearn={false} setupAction={<button>Subject setup</button>} />
  </StudioTenantProvider>);
  assert.doesNotMatch(restricted, /Learn from a source|Subject setup/);
  const discussion = renderToStaticMarkup(<StudioTenantProvider locationId="kb-test">
    <KnowledgeAsk locationId="kb-test" subjectId={statementId} discussionId={evidenceId} setup={null} />
  </StudioTenantProvider>);
  assert.match(discussion, /Discuss this proposal[\s\S]*Back to review/);
  assert.doesNotMatch(discussion, /Search scope|All subjects|Learn from a source/);
});

test("Source impact names saved histories and shared subjects without showing private content", () => {
  const html = renderToStaticMarkup(<SourceImpactCounts impact={{
    stamp: "private-version", libraryItems: 2, statements: 3, citations: 5, soleSupport: 1,
    subjects: 2, restrictedSources: 1, activeJobs: 0,
  }} />);
  assert.match(html, /<dt>Saved citations<\/dt><dd>5<\/dd>/);
  assert.match(html, /<dt>Subjects using this material<\/dt><dd>2<\/dd>/);
  assert.match(html, /<dt>Statements without other support<\/dt><dd>1<\/dd>/);
  assert.doesNotMatch(html, /private-version|Pending Knowledge jobs/);
});

test("Paste impact shows only relevant counts for a single submission", () => {
  const html = renderToStaticMarkup(<SourceImpactCounts target="paste" impact={{
    stamp: "fixture", libraryItems: 0, statements: 2, citations: 3, soleSupport: 1,
    subjects: 1, restrictedSources: 0, activeJobs: 1, pendingChanges: 4,
  }} />);
  assert.match(html, /Current Statements<\/dt><dd>2/);
  assert.match(html, /Saved citations<\/dt><dd>3/);
  assert.match(html, /Statements without other support<\/dt><dd>1/);
  assert.match(html, /Pending proposals<\/dt><dd>4/);
  assert.match(html, /Pending Knowledge jobs<\/dt><dd>1/);
  assert.doesNotMatch(html, /Library items|Subjects using this material|Restricted source bindings/);
});

test("A paste citation opens the cited section while its original is available", async () => {
  mockClient();
  const { SavedEvidenceViewer } = await import("./evidence/saved-evidence-viewer");
  const cite = savedEvidence({ subjectId: id, position: { ordinal: 2 } },
    { kind: "pasted_notes", name: "Pasted text", pasteId: sourceId, recordId: null, url: null });
  const html = renderToStaticMarkup(<SavedEvidenceViewer evidence={cite} />);
  assert.match(html, new RegExp(`/subjects/${id}/pastes/${sourceId}\\?section=3"[^>]*>Open original paste`));
  assert.match(html, /Pasted text, section 3/);
  const removed = renderToStaticMarkup(<SavedEvidenceViewer evidence={{ ...cite,
    source: { ...cite.source, removed: true, originalSaved: false }, fromSnapshot: true }} />);
  assert.match(removed, /original item was removed/);
  assert.doesNotMatch(removed, /Open original paste/);
});

test("Settings gives each pasted original its own controls and link", async () => {
  mockClient();
  mock.module("./subjects/[subjectId]/settings/actions", { namedExports: {
    changeCheckoutAction() {}, changeSourceAction() {}, saveSourceAction() {}, applySourceLifecycleAction() {}, previewSourceLifecycleAction() {},
  } });
  mock.module("./subjects/discovery-actions", { namedExports: { submitDiscoveryCommand() {} } });
  const { SourcesView } = await import("./subjects/[subjectId]/settings/sources-view");
  const props = { locationId: "fixture", subjectId: id, subjectName: "Platform", watches: [], labels: {} as never };
  const pastes = [{ id: sourceId, name: "Original A", canOpen: true, detached: false },
    { id: statementId, name: "Original B", canOpen: false, detached: true }];
  const html = renderToStaticMarkup(<SourcesView {...props} canEdit pastes={pastes} />);
  assert.match(html, new RegExp(`/subjects/${id}/pastes/${sourceId}"[^>]*>Original A`));
  assert.doesNotMatch(html, new RegExp(`/pastes/${statementId}`));
  assert.match(html, /aria-label="Remove from subject: Original A"/);
  assert.match(html, /aria-label="Reattach: Original B"/);
  for (const name of ["Original A", "Original B"]) {
    assert.match(html, new RegExp(`aria-label="Move to Bin: ${name}"`));
    assert.match(html, new RegExp(`aria-label="Delete forever: ${name}"`));
  }
  assert.doesNotMatch(html, /Check now|Turn off|Turn on/);
  const readonly = renderToStaticMarkup(<SourcesView {...props} canEdit={false} pastes={pastes} />);
  assert.doesNotMatch(readonly, /aria-label="(?:Reattach|Move to Bin|Delete forever):/);
  const empty = renderToStaticMarkup(<SourcesView {...props} canEdit={false} />);
  assert.match(empty, /This subject has no accepted sources yet/);
  assert.doesNotMatch(empty, /Pasted originals/);
});


test("An erased saved answer displays only a content-free notice", async () => {
  mockClient();
  const { KnowledgeAnswerCard } = await import("./subjects/[subjectId]/knowledge-ask");
  const html = renderToStaticMarkup(<KnowledgeAnswerCard turn={{
    id, erased: true, question: "fixture-erased-question", outcome: "known", status: "done", topicId: null, scope: "subject",
    claims: [{ statementId: id, revision: 1, evidenceId: sourceId, text: "fixture-erased-claim" }],
  }} />);
  assert.match(html, /privacy erasure removed this saved answer/);
  assert.doesNotMatch(html, /fixture-erased|Open saved evidence|Learn from a source/);
});

test("Library result links keep accepted and pending receipts in the same import scope", async () => {
  const { ImportKnowledgeLine, ImportResultLine } = await import("../../_components/import-knowledge-line");
  const { parseSubjectUpdates, subjectUpdateNavigation, subjectUpdatesHref } = await import("@/lib/studio/knowledge-update-review-policy");
  const { importResultTarget } = await import("@/lib/notifications/targets");
  const result = {
    subjectId: id, subject: "Storage", bindingId: evidenceId, jobIds: [statementId, evidenceId], active: true, completed: true,
    taught: { added: 1, updated: 0, confirmed: 1, review: 2, skips: ["No more storage details."] },
  };
  const markup = renderToStaticMarkup(<ImportResultLine recordId={sourceId} result={result} />);
  const links = Array.from(markup.matchAll(/href="([^"]+)"/g), match => new URL(match[1].replaceAll("&amp;", "&"), "https://example.test"));
  const [subject, applied, pending] = links;
  assert.equal(subject.pathname, `/studio/knowledge/subjects/${id}`);
  assert.equal(pending.pathname + pending.search, importResultTarget(sourceId, result));
  assert.equal(applied.searchParams.get("updates"), `applied:${sourceId}`);
  assert.equal(pending.searchParams.get("updates"), `source:${sourceId}`);
  assert.match(markup, /Added 1 · Confirmed 1/);
  assert.match(markup, /Review 2/);
  assert.match(markup, /Learning in progress/);
  assert.match(markup, /<details><summary[^>]*>Skipped source material<\/summary>.*No more storage details/);
  assert.equal(renderToStaticMarkup(<ImportKnowledgeLine knowledge={null} hasResult={false} />), "");
  const empty = renderToStaticMarkup(<ImportResultLine recordId={sourceId} result={{ ...result, active: false,
    taught: { added: 0, updated: 0, review: 0, dismissed: 1, duplicates: 1 } }} />);
  assert.match(empty, /No accepted changes.*Repeated confirmation 1 · Skipped 1/);
  assert.doesNotMatch(empty, /already known|updates=/i);

  const filter = parseSubjectUpdates(pending.searchParams.get("updates"), undefined,
    pending.searchParams.get("binding"), pending.searchParams.get("runs"));
  assert.deepEqual(filter.jobIds, result.jobIds);
  assert.equal(filter.bindingId, result.bindingId);
  const local = [statementId, evidenceId].map(update => ({ id: update, subjectId: id, targetInsightId: null, action: "add" }));
  const first = subjectUpdateNavigation(local, id);
  assert.equal(first.current?.id, statementId);
  assert.equal(first.previous, undefined);
  assert.equal(first.next?.id, evidenceId);
  const next = new URL(subjectUpdatesHref(id, { ...filter, updateId: first.next?.id }), "https://example.test");
  assert.equal(next.searchParams.get("runs"), pending.searchParams.get("runs"));
  assert.equal(next.searchParams.get("binding"), pending.searchParams.get("binding"));
  const last = subjectUpdateNavigation(local, id, next.searchParams.get("update") ?? undefined);
  assert.equal(last.previous?.id, statementId);
  assert.equal(last.next, undefined);
});

test("Library transcript markup keeps distinct same-second targets and displays authorized historical proof", async () => {
  mockClient();
  const { TranscriptLines } = await import("../../_components/transcript-lines");
  const { SavedTranscriptProof } = await import("../../_components/saved-transcript-proof");
  const transcript = renderToStaticMarkup(<TranscriptLines text={"[00:00:12] Current first line.\n[00:00:12] Current second line."} />);
  assert.equal(transcript.match(/id="tl-12"/g)?.length, 1);
  assert.match(transcript, /id="transcript-line-1" tabindex="-1"[^>]*>.*Current second line/);
  const evidence = savedEvidence({ positionStatus: "verified_native", position: { type: "speech", start_sec: 12.25, end_sec: 12.75 } });
  const historical = renderToStaticMarkup(<SavedTranscriptProof citation={{ evidence, line: null }} />);
  assert.match(historical, /id="saved-citation" tabindex="-1"/);
  assert.match(historical, /Our \$97 membership launched\./);
  assert.match(historical, /0:12\.25–0:12\.75/);
  assert.match(historical, /Version .*different capture.*current transcript/);
  const matched = renderToStaticMarkup(<SavedTranscriptProof citation={{ evidence, line: 1 }} />);
  assert.doesNotMatch(matched, /different capture/);
  const unavailable = renderToStaticMarkup(<SavedTranscriptProof citation={null} />);
  assert.match(unavailable, /This saved citation is unavailable/);
  assert.doesNotMatch(unavailable, /membership|Version/);
});

test("topic history shows attribution, retained links, pins, and available Undo controls", async () => {
  mockClient();
  const { TopicHistory } = await import("./subjects/[subjectId]/topic-structure-history");
  const shared = { attribution: "You", createdAt: "2026-12-14T12:00:00Z", reason: null, restoredOperation: null };
  const html = renderToStaticMarkup(<TopicHistory locationId="fixture" subjectId={id} page={1} hasNext items={[
    { ...shared, id: "change-a", topicId: sourceId, operation: "merge", topicName: "Water supply", destinationName: "Garden",
      statementCount: 1, namePinned: false, positionPinned: false, undone: false },
    { ...shared, id: "change-b", topicId: sourceId, operation: "pins", topicName: "Water supply", destinationName: null,
      statementCount: 0, namePinned: true, positionPinned: false, undone: true },
  ]} />);
  assert.match(html, /Topic history/);
  assert.match(html, /You[^<]*<time/);
  assert.match(html, new RegExp(`topic=${sourceId}`));
  assert.match(html, /Name pinned · Position unpinned/);
  assert.match(html, /1 Statement moved/);
  assert.equal((html.match(/aria-label="Undo topic change/g) ?? []).length, 1);
  assert.match(html, /Newer changes/);
  assert.match(html, /Older changes/);
});

test("Library section results show durable progress, a stopped pass, and final counts", async () => {
  const { ImportResultLine } = await import("../../_components/import-knowledge-line");
  const result = {
    subjectId: id, subject: "Storage", bindingId: evidenceId, jobIds: [statementId, evidenceId],
    active: true, completed: true, taught: { added: 2, updated: 0, review: 1, skips: ["No OCR text was saved for this slide."] },
    progress: [{ part: "body" as const, done: 16, total: 16 }, { part: "slides" as const, done: 3, total: 10 }],
  };
  const working = renderToStaticMarkup(<ImportResultLine recordId={sourceId} result={result} />);
  assert.match(working, /Transcript 16 of 16 sections saved/);
  assert.match(working, /Slides 3 of 10 sections saved/);
  assert.match(working, /Added 2.*Review 1/);
  assert.doesNotMatch(working, /No accepted changes/);
  const stopped = renderToStaticMarkup(<ImportResultLine recordId={sourceId} result={{ ...result, active: false, failed: true }} />);
  assert.match(stopped, /Learning stopped.*Slides 3 of 10 sections saved/);
  const completed = renderToStaticMarkup(<ImportResultLine recordId={sourceId} result={{ ...result, active: false,
    progress: result.progress.map(part => ({ ...part, done: part.total })) }} />);
  assert.match(completed, /Added 2 · Updated 0.*Review 1/);
  assert.match(completed, /Slides 10 of 10 sections saved/);
  assert.match(completed, /<summary[^>]*>Skipped source material<\/summary>.*No OCR text/);
});
