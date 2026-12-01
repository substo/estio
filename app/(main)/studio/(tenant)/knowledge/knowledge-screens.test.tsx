import React from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { KnowledgeBrief, KnowledgeSubjectSummary } from "@/lib/studio/knowledge-base";
import type { KnowledgeScreenEvidence, KnowledgeTakeaway, KnowledgeUpdateCard } from "@/lib/studio/knowledge-screens-data";
import { EmptyKnowledge, KnowledgeNav } from "./screen-ui";
import { KnowledgeBriefPanel } from "./subjects/[subjectId]/brief";
import { SubjectTakeaways } from "./subjects/[subjectId]/takeaways";
import { SubjectCards } from "./subjects/subject-cards";
import { UpdateCard } from "./updates/update-card";

Object.assign(globalThis, { React });

const id = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const sourceId = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
const evidence: KnowledgeScreenEvidence = {
  id, sourceId, title: "Creator walkthrough", savedSource: true, authority: "expert",
  citation: { quote: "Our $97 membership launched.", start_sec: 65 },
  sourceUrl: "https://www.youtube.com/watch?v=i4z0kCcByY8",
};

test("Subject cards surface headlines, lens totals and subject-filtered updates", () => {
  const subject: KnowledgeSubjectSummary = { id, name: "Platform", subject: { template: "platform", lenses: ["offer"], is_our_business: true },
    headline: "Three creators launched memberships.", stale: true, pending_updates: 3, lensCounts: { offer: 4 } };
  const html = renderToStaticMarkup(<SubjectCards subjects={[subject]} />);
  assert.match(html, /Three creators launched memberships/);
  assert.match(html, /Offers <span[^>]*>4/);
  assert.match(html, /Summary needs refresh/);
  assert.match(html, new RegExp(`/studio/knowledge/updates\\?subject=${id}`));
  assert.match(html, /3 updates waiting/);
});

test("Knowledge home navigation keeps All takeaways reachable and the first-run action explicit", () => {
  const html = renderToStaticMarkup(<><KnowledgeNav current="subjects" /><EmptyKnowledge title="No subjects yet" action={<button>New subject</button>}>Group your takeaways.</EmptyKnowledge></>);
  assert.match(html, /href="\/studio\/knowledge\?view=takeaways"[^>]*>All takeaways/);
  assert.match(html, /No subjects yet/);
  assert.match(html, /<button>New subject<\/button>/);
});

test("brief renders real Markdown and an accessible takeaway link inside a native disclosure", () => {
  const brief: KnowledgeBrief = { topic_id: id, headline: "Headline", summary: "Short synthesis.",
    brief: `## Offers\n\n- **Membership** [t:${id}]\n- Literal \`[t:${id}]\`\n\n<script>bad()</script>`,
    cited_insight_ids: [id], version: 1, stale: false, stale_since: null, generated_by_job_id: null, model: null, updated_at: "2026-12-01" };
  const html = renderToStaticMarkup(<KnowledgeBriefPanel brief={brief} />);
  assert.match(html, /Short synthesis/);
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
  const html = renderToStaticMarkup(<SubjectTakeaways takeaways={[takeaway]} lens="offer" />);
  assert.match(html, /Creator A/);
  assert.match(html, /Unverified speaker claim/);
  assert.match(html, /<details[^>]*><summary/);
  assert.match(html, /Our \$97 membership launched/);
  assert.match(html, new RegExp(`/studio/library/${sourceId}\\?citationEvidence=${id}#transcript`));
  assert.match(html, /&amp;t=65"[^>]*>Open at 00:01:05/);
  assert.doesNotMatch(renderToStaticMarkup(<SubjectTakeaways takeaways={[{ ...takeaway, independentlySupported: true }]} />), /Unverified speaker claim/);
});

test("review card pairs earlier and proposed statements and collapses reasoning", () => {
  const card = { update: { subject_id: id, action: "revise", proposed_lens: "pricing", proposed_topic_path: [], authority: "official", reasoning: "The price changed." },
    before: "$50 per month", after: "$55 per month", evidence: [evidence] } as KnowledgeUpdateCard;
  const html = renderToStaticMarkup(<UpdateCard card={card} subjectName="Platform" headingId="price-change" />);
  assert.match(html, /<dt[^>]*>Before<\/dt><dd[^>]*>\$50 per month/);
  assert.match(html, /<dt[^>]*>Proposed change<\/dt><dd[^>]*>\$55 per month/);
  assert.match(html, /<details class="[^"]*"><summary[^>]*>.*Model reasoning<\/summary>/);
});
