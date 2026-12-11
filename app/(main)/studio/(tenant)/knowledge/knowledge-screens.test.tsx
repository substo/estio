import React from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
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
import { UpdateCard } from "./inbox/update-card";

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
  assert.match(html, new RegExp(`/studio/knowledge/inbox\\?subject=${id}`));
  assert.match(html, /3 updates waiting/);
});

test("Knowledge home navigation keeps All takeaways reachable and the first-run action explicit", () => {
  const html = renderToStaticMarkup(<><KnowledgeNav current="subjects" /><EmptyKnowledge title="No subjects yet" action={<button>New subject</button>}>Group your takeaways.</EmptyKnowledge></>);
  assert.match(html, /href="\/studio\/knowledge\?view=takeaways"[^>]*>All takeaways/);
  assert.match(html, /No subjects yet/);
  assert.match(html, /<button>New subject<\/button>/);
});

test("The Inbox link carries the number of waiting updates and the inbox is the only review link", () => {
  const html = renderToStaticMarkup(<KnowledgeNav current="inbox" pending={7} />);
  assert.match(html, /aria-current="page"[^>]*href="\/studio\/knowledge\/inbox">Inbox<span[^>]*aria-label="7 waiting"[^>]*>7<\/span>/);
  assert.doesNotMatch(html, /\/updates|>Updates</);
  assert.doesNotMatch(renderToStaticMarkup(<KnowledgeNav current="inbox" pending={0} />), /inbox-count/);
  assert.match(renderToStaticMarkup(<KnowledgeNav current="subjects" pending={250} />), />99\+</);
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
