import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
Object.assign(globalThis, { React });
import { StudioTenantProvider } from "./studio-tenant-context";
import { AgentDraftProvider, DraftPanel } from "./agent-workspace";
import { AgentChat } from "./agent-chat";
import type { AgentTurnView } from "@/lib/studio/agent";
import type { CreationRecord } from "@/lib/studio/creation-policy";

const record: CreationRecord = { id: "r1", version: 3, templateId: null, state: { schema: 1, brief: "", source: null, history: [],
  direction: { choice: "conversation", publisher: "", viewer: "", goal: "", angle: "", rationale: "" },
  stages: { Hook: { text: "Old hook text", approved: true, shortlist: [], previous: { text: "", approved: false } } } } };
const base: Omit<AgentTurnView, "id" | "status" | "result"> = { provider: "location_order", target: null, selection: null, seq: 1, message: "Make the opener sharper", error: null, activity: [], waiting: null, route: null, inputs: { reads: [], checks: [], context: ["Your message"] } };
const done: AgentTurnView = { ...base, id: "t1", status: "done", route: "Your Mac subscription · codex", activity: ["Searched the saved source for “opening” · 2 passages"],
  inputs: { reads: [{ tool: "Searched the saved source for “opening” · 2 passages", items: ["MrBeast · characters 0–420"] }], checks: [], context: ["Your message"] },
  result: { reply: "Is this promoting Substo or a customer's video?", choices: ["Promote Substo to new creators", "A customer's video"], decisions: [{ key: "style", value: "punchy", basis: "sharper" }], plan: ["Pick the publisher"],
    proposals: [{ stage: "Hook", text: "Two openings, one promise.", rationale: "Uses the opener finding.", verify: ["Studio shows both openings"], evidenceIds: ["f:1"],
      evidence: [{ id: "f:1", label: "L", quote: "The opening sets the promise.", sourceId: "s1", at: 42 }] }] } };
const render = (turns: AgentTurnView[], plan: string[] = [], extra: Partial<React.ComponentProps<typeof AgentChat>> = {}, initialRecord: CreationRecord | null = record) => renderToStaticMarkup(
  <StudioTenantProvider locationId="loc"><AgentDraftProvider recordId="r1" sessionKey="t" initialRecord={initialRecord} initialPlan={plan}>
    <AgentChat locationId="loc" source={{ id: "s1", version: 1, title: "MrBeast on openings", hasText: true }} initialTurns={turns} provider="location_order" onProvider={() => {}} scope="test" {...extra} />
    <DraftPanel />
  </AgentDraftProvider></StudioTenantProvider>);

test("opening is a conversation with one composer and no setup form", () => {
  const html = render([]);
  assert.match(html, /MrBeast on openings/);
  assert.match(html, /Start for me/);
  assert.equal((html.match(/data-assistant-field/g) ?? []).length, 1);                 // one composer (the optional audience note lives in the Draft panel)
  assert.ok(!/<form|<input type="text"|role="tab"/.test(html));
});

test("a reloaded turn shows the real reads, cited proposal, claims to verify, quick replies, plan and the draft", () => {
  const html = render([done], ["Pick the publisher"]);
  assert.match(html, /Searched the saved source/);
  assert.match(html, /Proposed Hook/);
  assert.match(html, /“The opening sets the promise\.”/);
  assert.match(html, /id="proposal-t1-0" tabindex="-1"/);
  assert.match(html, /href="\/studio\/library\/s1\?citationTurn=t1&amp;citationProposal=0&amp;citationItem=f%3A1#transcript"/);
  assert.match(html, /target="_blank"[^>]*>Open cited passage \(new tab\)/);
  assert.match(html, /Check before filming: Studio shows both openings/);
  assert.match(html, /Use as Hook/);
  assert.match(html, /Promote Substo to new creators/);
  assert.match(html, /Next steps/);
  assert.match(html, /Old hook text/);
  assert.match(html, /What this answer used/);
});

test("running and failed turns state what happened without internal reasoning", () => {
  const running = render([{ ...base, id: "t2", status: "running", waiting: "queued", activity: ["Read a saved passage"], result: null }]);
  assert.match(running, /Read a saved passage/);
  assert.match(running, /Waiting for your computer or provider/);
  assert.match(running, /disabled=""/);
  const failed = render([{ ...base, id: "t3", status: "failed", error: "The model run stopped before answering.", result: null }]);
  assert.match(failed, /Nothing was changed/);
  assert.match(failed, /Send again/);
  const recovered = render([{ ...base, id: "t0", status: "failed", error: "The assistant could not start.", result: null }, done]);
  assert.match(recovered, /Earlier request failed/);
  assert.match(recovered, /The assistant could not start/);
  assert.doesNotMatch(recovered, /role="alert"|Send again/);
});

test("a fresh entry offers Resume versus Start new inline, without attaching to the old draft", () => {
  const resume = { id: "old", title: "Earlier hook work", turns: 2, updatedAt: "2026-11-20T10:00:00Z", href: "/studio/library/s1?mode=create&draft=old" };
  const html = render([], [], { resume }, null);
  assert.match(html, /You already started a draft from this source/);
  assert.match(html, /href="\/studio\/library\/s1\?mode=create&amp;draft=old"[^>]*>Resume that draft/);
  assert.match(html, />Start new</);
  assert.match(html, /Start for me/);
  assert.ok(!/Start a new draft/.test(html), "no duplicate new-draft link before there is a draft");
  // Resuming an explicit draft shows no offer, and a new-draft action is available straight away.
  const resumed = render([], [], { resume, newDraftHref: "/x" });
  assert.ok(!/already started a draft/.test(resumed));
  assert.match(resumed, /Start a new draft/);
});

test("a proposal for an existing Script says it replaces it (undoable); long quotes preview on whole words with the full quote one click away", () => {
  const long = "The opening sets the promise for the viewer and then every later moment pays that promise off before the practice section begins, which is why the structure works for first-time creators making their own videos and measuring what holds attention across both openings.";
  const withScript: CreationRecord = { ...record, state: { ...record.state, stages: { ...record.state.stages, Script: { text: "Saved six minute script", approved: true, shortlist: [], targetSeconds: 360 } } } };
  const turn: AgentTurnView = { ...done, result: { ...done.result!, proposals: [{ stage: "Script", text: "A different script", rationale: "r", verify: [], evidenceIds: ["f:1"],
    evidence: [{ id: "f:1", label: "L", quote: long, sourceId: "s1", at: 42 }] }] } };
  const html = render([turn], [], {}, withScript);
  assert.match(html, />Replace saved Script</);
  assert.match(html, /This replaces your saved Script\. <strong>Undo last change<\/strong>/);
  assert.ok(!/>Use as Script</.test(html));
  assert.match(html, /Show full quote/);
  assert.ok(html.includes(`“${long}”`), "the full saved quote is present unaltered");
  const preview = /“([^“”]*…)”/.exec(html)![1];
  assert.ok(long.startsWith(preview.slice(0, -1)), "the preview is an exact prefix");
  assert.ok(/\s/.test(long[preview.length - 1] ?? " ") || long[preview.length - 1] === undefined || /\W/.test(long[preview.length - 1]), "the preview ends before a word boundary, not inside a word");
  // No saved Script: the plain wording, no replace warning.
  const plain = render([turn], [], {}, record);
  assert.match(plain, />Use as Script</);
  assert.ok(!/This replaces your saved Script/.test(plain));
});

test("complete concept proposals render as comparable ideas and show the active direction", () => {
  const ideaText = (title: string) => `Title: ${title}\nPremise: Test two openings.\nAudience: First-time creators.\nSpoken opening: Which shot keeps its promise?\nPayoff: See the two takes side by side.`;
  const first = ideaText("Show the result");
  const concept = { stage: "Concept" as const, text: first, rationale: "Two comparable takes.", verify: [], evidenceIds: [], evidence: [] };
  const turn = { ...done, result: { ...done.result!, proposals: [concept, { ...concept, text: ideaText("Ask the question") }, { ...concept, text: "An earlier idea still renders in full." }] } };
  const saved: CreationRecord = { ...record, state: { ...record.state, stages: { Concept: { text: first, approved: true, shortlist: [first] } } } };
  const html = render([turn], [], {}, saved);
  assert.equal((html.match(/>Use idea as brief</g) ?? []).length, 3);
  assert.doesNotMatch(html, />Use as brief</);
  const existing = render([turn], [], {}, { ...saved, state: { ...saved.state, brief: "A saved pitch" } });
  assert.doesNotMatch(existing, />Use idea as brief</);
  assert.match(html, /Current direction · Show the result/);
  assert.match(html, /Spoken opening <\/dt><dd[^>]*>“Which shot keeps its promise\?”/);
  assert.match(html, /aria-label="Compare Ask the question"/);
  assert.match(html, /Shortlisted/);
  assert.match(html, /An earlier idea still renders in full\./);
  assert.match(html, /aria-label="Compare An earlier idea still renders in full\."/);
  assert.equal((html.match(/>Shortlist</g) ?? []).length, 2);
});

test("a citation on the saved script can become a supporting clip", () => {
  const script = "Compare the first two shots.";
  const turn = { ...done, result: { ...done.result!, proposals: [{ ...done.result!.proposals[0], stage: "Script" as const, text: script }] } };
  const saved: CreationRecord = { ...record, state: { ...record.state, stages: { Script: { text: script, approved: true, shortlist: [] } } } };
  const html = render([turn], [], {}, saved);
  assert.match(html, /href="\/studio\/content\/r1\?mode=script&amp;clipTurn=t1&amp;clipProposal=0&amp;clipSource=s1&amp;clipItem=f%3A1"[^>]*>Plan supporting clip/);
  assert.doesNotMatch(render([turn]), /Plan supporting clip/);
});

test("the composer discloses a disabled internet research toggle until the Mac is ready", () => {
  const html = render([]);
  assert.match(html, /Use internet research/);
  assert.match(html, /Connect a ready Mac with Studio companion 24/);
  assert.match(html, /<input type="checkbox" disabled="" aria-describedby=/);
});

test("the composer keeps web research and length inside settings and preserves reply actions", () => {
  const html = render([done]);
  const settings = html.indexOf("data-assistant-options");
  assert.ok(settings > html.indexOf("data-assistant-field"));
  assert.match(html.slice(settings), /aria-label="Assistant settings"/);
  assert.match(html.slice(settings), /Use internet research/);
  assert.match(html.slice(settings), /data-length-target/);
  assert.doesNotMatch(html, />Go wider<|>Go deeper<|>Simplify</);
  assert.match(html, /Use as brief/);
  assert.match(html, /href="\/studio\/content\/r1\?mode=script&amp;brief=open"[^>]*>Open script editor/);
  assert.doesNotMatch(render([], [], {}, null), /Open script editor/);
  assert.match(html, /Promote Substo to new creators/);
  const existing = render([done], [], {}, { ...record, state: { ...record.state, brief: "Keep my own brief." } });
  assert.doesNotMatch(existing, /Use as brief/);
});

test("route consent stays visible when settings are closed and introductions give way to the conversation", () => {
  const paid = render([done], [], { provider: "openai" });
  const composer = paid.slice(0, paid.indexOf("data-assistant-options"));
  assert.match(composer, /Sending authorizes a paid OpenAI API request/);
  assert.doesNotMatch(composer, /I’m looking at|Process with|Use internet research/);
  assert.match(render([], [], { provider: "location_order" }), /Location AI order and may incur charges/);
  assert.doesNotMatch(render([], [], { provider: "subscription" }), /Sending authorizes|may incur charges/);
});
