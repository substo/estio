import React from "react";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { KnowledgeSubjectSummary } from "@/lib/studio/knowledge-base";
import type { TopicLayers } from "@/lib/studio/knowledge-synthesis";
import type { KnowledgeScreenEvidence, KnowledgeTakeaway, KnowledgeUpdateCard } from "@/lib/studio/knowledge-screens-data";
import KnowledgeError from "./error";
import KnowledgeLoading from "./loading";
import { EmptyKnowledge, KnowledgeNav } from "./screen-ui";
import { KnowledgeBriefPanel } from "./subjects/[subjectId]/brief";
import { SubjectTakeaways } from "./subjects/[subjectId]/takeaways";
import { SubjectCards } from "./subjects/subject-cards";
import { UpdateCard } from "./_review/update-card";

Object.assign(globalThis, { React });

const id = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const sourceId = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
const evidence: KnowledgeScreenEvidence = {
  id, sourceId, title: "Creator walkthrough", savedSource: true, authority: "expert",
  citation: { quote: "Our $97 membership launched.", start_sec: 65 },
  sourceUrl: "https://www.youtube.com/watch?v=i4z0kCcByY8",
};

test("Subject cards surface headlines, lens totals and the subject review link", () => {
  const subject: KnowledgeSubjectSummary = { id, name: "Platform", subject: { template: "platform", lenses: ["offer"], is_our_business: true },
    headline: "Three creators launched memberships.", stale: true, pending_updates: 3, lensCounts: { offer: 4 } };
  const html = renderToStaticMarkup(<SubjectCards subjects={[subject]} />);
  assert.match(html, /Three creators launched memberships/);
  assert.match(html, /Offers <span[^>]*>4/);
  assert.match(html, /Summary needs refresh/);
  assert.match(html, new RegExp(`/studio/knowledge/subjects/${id}\\?updates=1`));
  assert.match(html, /3 updates waiting/);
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

test("A citation to Knowledge evidence opens the excerpt; a Library item opens its record", async () => {
  const { EvidenceQuote } = await import("./screen-ui");
  const knowledge = renderToStaticMarkup(<ul><EvidenceQuote evidence={{ ...evidence, savedSource: false, id: null, title: "Pasted notes" }} /></ul>);
  assert.match(knowledge, new RegExp(`href="/studio/knowledge/excerpts/${sourceId}"`));
  assert.doesNotMatch(knowledge, /\/studio\/library\//);
  const library = renderToStaticMarkup(<ul><EvidenceQuote evidence={{ ...evidence, id: null }} /></ul>);
  assert.match(library, new RegExp(`href="/studio/library/${sourceId}"`));
});

test("Excerpt view shows the content, position and source name", async () => {
  const { ExcerptDetail } = await import("./excerpts/[excerptId]/excerpt-detail");
  const html = renderToStaticMarkup(<ExcerptDetail excerpt={{ id, content: "We chose Postgres.", position: { path: "docs/db.md", line_start: 4, line_end: 9 },
    createdAt: "2026-12-01T10:00:00Z", sourceName: "Estio repo docs", sourceKind: "local_project", subjectId: id, libraryRecordId: null, url: null }} />);
  assert.match(html, /Estio repo docs/);
  assert.match(html, /docs\/db\.md · Lines 4-9/);
  assert.match(html, /<blockquote[^>]*>We chose Postgres\./);
  assert.doesNotMatch(html, /Open in Library/);
});

test("A citation to a deleted Library item opens its saved excerpt and says the source was removed", async () => {
  const { EvidenceQuote } = await import("./screen-ui");
  const { ExcerptDetail } = await import("./excerpts/[excerptId]/excerpt-detail");
  const excerptId = "11111111-1111-4111-8111-111111111111";
  const gone = renderToStaticMarkup(<ul><EvidenceQuote evidence={{ ...evidence, savedSource: false, id: null, excerptId, title: "Old video" }} /></ul>);
  assert.match(gone, new RegExp(`href="/studio/knowledge/excerpts/${excerptId}"`));
  assert.doesNotMatch(gone, /\/studio\/library\//);
  const html = renderToStaticMarkup(<ExcerptDetail excerpt={{ id: excerptId, content: "The quoted passage.", position: {}, createdAt: "2026-12-01T10:00:00Z",
    sourceName: "Old video", sourceKind: "library_item", subjectId: id, libraryRecordId: null, url: null, sourceRemoved: true }} />);
  assert.match(html, /Source removed/);
  assert.match(html, /The quoted passage\./);
  assert.doesNotMatch(html, /Open in Library/);
});

// ---- Knowledge v2: review and undo in place on the subject page (slice 1.7) ----

const quoteOf = (over: Partial<import("@/lib/studio/knowledge-v2-review-policy").V2Quote> = {}) => ({
  id: "q1", quote: "Local models must fit a 16 GB Mac.", title: "Pasted text", authority: "internal" as const, anchored: true, href: null,
  position: "Pasted text, section 3", ...over,
});
const v2Base: import("@/lib/studio/knowledge-v2-review-policy").V2Change = {
  id: sourceId, kind: "revise", state: "pending", reason: "ask_first", automatic: false, undone: false, stale: false, topicId: id,
  before: "Local models must fit a 12 GB Mac.", after: "Local models must fit a 16 GB Mac.", linked: null, retiring: [],
  why: "The paste raises the memory limit.", quotes: [quoteOf()], restored: null, authority: "internal",
  createdAt: "2026-12-12T10:00:00.000Z", decidedAt: null,
};

test("a waiting proposal shows the diff, the exact quote and its position, with Keep and Skip", async () => {
  const { V2ChangeView } = await import("./subjects/[subjectId]/v2-change-view");
  const html = renderToStaticMarkup(<V2ChangeView change={v2Base} subjectName="Platform" path={["Architecture"]} canDecide />);
  assert.match(html, /aria-label="Revision in Platform"/);
  assert.match(html, /Architecture/);
  assert.match(html, /Waiting for you/);
  assert.match(html, /<del>[^]*12[^]*<\/del>/);
  assert.match(html, /<ins>[^]*16[^]*<\/ins>/);
  assert.match(html, /The paste raises the memory limit/);
  assert.match(html, /<blockquote[^>]*>Local models must fit a 16 GB Mac\./);
  assert.match(html, /Pasted text, section 3/);
  assert.match(html, /<button[^>]*>Keep<\/button>/);
  assert.match(html, /<button[^>]*>Skip<\/button>/);
  assert.doesNotMatch(html, /Undo/);
});

test("a saved excerpt quote opens its saved position; a change without a saved quote says so", async () => {
  const { V2ChangeView } = await import("./subjects/[subjectId]/v2-change-view");
  const withLink = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform"
    change={{ ...v2Base, quotes: [quoteOf({ href: `/studio/knowledge/excerpts/${sourceId}`, position: "Exact saved position" })] }} />);
  assert.match(withLink, new RegExp(`href="/studio/knowledge/excerpts/${sourceId}"[^>]*>Open saved position`));
  const none = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, quotes: [] }} />);
  assert.match(none, /No quote was saved with this change/);
});

test("a stale proposal explains itself, turns Keep off and leaves Skip available", async () => {
  const { V2ChangeView } = await import("./subjects/[subjectId]/v2-change-view");
  const html = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, stale: true }} />);
  assert.match(html, /data-testid="v2-stale"[^>]*>[^]*changed after the proposal was written/);
  assert.match(html, /Out of date/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Keep<\/button>/);
  assert.match(html, /<button class="(?:(?!disabled="")[^>])*">Skip<\/button>/);
  // The answer to a Keep that raced a newer change is shown in place, and the page is told to refresh.
  const answered = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, stale: true }}
    feedback={{ tone: "refresh", refresh: true, message: "This takeaway changed after the proposal was written. Nothing was saved. The current text is shown." }} />);
  assert.match(answered, /role="status" data-tone="refresh"[^>]*>[^]*Nothing was saved/);
});

test("a conflict waits for a decision and a viewer without decision rights cannot Keep or Skip", async () => {
  const { V2ChangeView } = await import("./subjects/[subjectId]/v2-change-view");
  const conflict = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, reason: "conflict" }} />);
  assert.match(conflict, /Conflict in Platform/);
  assert.match(conflict, /Two sources disagree/);
  const viewer = renderToStaticMarkup(<V2ChangeView canDecide={false} subjectName="Platform" change={v2Base} />);
  assert.match(viewer, /An owner or admin can review this change/);
  assert.doesNotMatch(viewer, />Keep<|>Skip</);
});

test("an automatic change offers Undo; its confirmation says what comes back", async () => {
  const { V2ChangeView, undoConfirmCopy } = await import("./subjects/[subjectId]/v2-change-view");
  const applied = { ...v2Base, state: "applied" as const, reason: null, automatic: true, decidedAt: "2026-12-12T10:00:01.000Z" };
  const html = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={applied} />);
  assert.match(html, /Applied automatically/);
  assert.match(html, /<button[^>]*>[^]*Undo<\/button>/);
  assert.doesNotMatch(html, />Keep<|>Skip</);
  assert.match(undoConfirmCopy({ kind: "revise" }), /earlier text and quotes/);
  assert.match(undoConfirmCopy({ kind: "add" }), /Nothing is deleted/);
  const blocked = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...applied, stale: true }} />);
  assert.match(blocked, /<button[^>]*disabled=""[^>]*>[^]*Undo<\/button>/);
  assert.match(blocked, /data-testid="v2-undo-reason"[^>]*>A takeaway has changed since this change/);
});

test("after Undo the restored text and its quotes show in place and Undo is gone", async () => {
  const { V2ChangeView } = await import("./subjects/[subjectId]/v2-change-view");
  const undone = { ...v2Base, state: "applied" as const, reason: null, automatic: true, undone: true,
    restored: { text: "Local models must fit a 12 GB Mac.", quotes: [quoteOf({ id: "q0", quote: "Baseline quote 4", title: "Pasted notes", position: "Exact saved position" })] } };
  const html = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={undone}
    feedback={{ tone: "done", refresh: true, message: "Undone. The earlier text and quotes are back." }} />);
  assert.match(html, /Revision in Platform \(undone\)/);
  assert.match(html, /data-testid="v2-restored"[^>]*>[^]*Restored by undo[^]*12 GB Mac[^]*<blockquote[^>]*>Baseline quote 4/);
  assert.match(html, /role="status"[^>]*>[^]*Undone\./);
  assert.doesNotMatch(html, /<button[^>]*>[^<]*(<svg[^>]*>[^]*?<\/svg>)?Undo<\/button>/);
});

test("an add, a merge and a link each read as what they do", async () => {
  const { V2ChangeView } = await import("./subjects/[subjectId]/v2-change-view");
  const add = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, kind: "add", before: null }} />);
  assert.match(add, /New takeaway in Platform/);
  assert.match(add, /<ins>[^]*16 GB/);
  const merge = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, kind: "merge", retiring: ["Estio is built with Next.js."] }} />);
  assert.match(merge, /Takeaways replaced by this merge[^]*Estio is built with Next\.js/);
  const link = renderToStaticMarkup(<V2ChangeView canDecide subjectName="Platform" change={{ ...v2Base, kind: "link", before: "CRM", after: null, linked: "Studio" }} />);
  assert.match(link, /data-testid="v2-link"[^>]*>[^]*CRM[^]*Links to[^]*Studio/);
});

test("the review controls are real buttons that wrap on a 390px screen and keep keyboard order", async () => {
  const { V2ChangeView } = await import("./subjects/[subjectId]/v2-change-view");
  const html = renderToStaticMarkup(<V2ChangeView change={v2Base} subjectName="Platform" canDecide />);
  // Keep and Skip are native buttons in document order after the text and quotes, with no positive tab order.
  assert.ok(html.indexOf("<blockquote") < html.indexOf(">Keep<") && html.indexOf(">Keep<") < html.indexOf(">Skip<"));
  assert.doesNotMatch(html, /tabindex="[1-9]/);
  assert.match(html, /<section[^>]*id="knowledge-update-[^"]+"[^>]*tabindex="-1"[^>]*aria-label="Revision in Platform"/);
  // Rows wrap and long text breaks, so nothing scrolls sideways at 390px.
  assert.match(html, /flex flex-wrap items-start justify-between/);
  assert.match(html, /flex flex-wrap items-center gap-1\.5/);
  assert.match(html, /break-words/);
  assert.doesNotMatch(html, /overflow-x-(scroll|auto)/);
});

test("the setup review shows a nested outline and one acceptance separate from source review", async () => {
  mock.module("./_review/discussion-actions", { namedExports: { decideKnowledgeSetupProposal() {} } });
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
