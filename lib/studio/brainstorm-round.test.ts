import { strict as assert } from "node:assert";
import test from "node:test";
import type { AgentFinal, AgentProposal } from "./agent-policy";
import { brainstormIdeas, readBriefChoice, selectedBrief } from "./brainstorm-round";
import { roundDirection, brainstormFields } from "./video-brainstorm";
import { VIDEO_BRIEF_FIELD_LIMITS } from "./video-creation-context";

const pitch: AgentProposal = {
  stage: "Concept", evidenceIds: [], verify: ["Check show dates."], rationale: "Compare two visits.",
  text: "Title: Two visits\nPremise: Show the change.\nAudience: Visitors\nSpoken opening: Which is quieter?\nPayoff: Plan a visit.",
};
const answer: AgentFinal = {
  reply: "A short brief.", choices: [], decisions: [], plan: [],
  proposals: [{ ...pitch, stage: "Script" }, { ...pitch, replaces: "Text to replace" }, pitch],
};

test("selection uses the same visible Concept as the reader, with checks intact", () => {
  const ideas = brainstormIdeas(answer);
  assert.equal(ideas.length, 1);
  assert.equal(ideas[0].title, "Two visits");
  assert.equal(ideas[0].text, "Show the change.");
  assert.equal(selectedBrief(answer, 0), pitch.text + "\n\nCheck before filming\nCheck show dates.");
  assert.throws(() => selectedBrief(answer, 1));
  assert.equal(selectedBrief(answer), answer.reply);
  assert.throws(() => selectedBrief({ ...answer, reply: "x".repeat(4001) }));
});

test("only validated cards become options, never sentences or interactive markup", () => {
  const reply = "Which?\n```a2ui\n" + JSON.stringify({ components: [
    { type: "cards", items: [{ title: "An experiment", body: "Count birds." }] },
  ] }) + "\n```";
  const result = { ...answer, proposals: [], reply };
  assert.equal(selectedBrief(result, 0), "An experiment\n\nCount birds.");
  assert.equal(selectedBrief(result), "Which?");
  assert.deepEqual(brainstormIdeas({ ...result, reply: "1. An experiment" }), []);
});

test("the browser can only identify a saved reply and option", () => {
  const ids = { recordId: crypto.randomUUID(), turnId: crypto.randomUUID() };
  assert.deepEqual(readBriefChoice({ ...ids, idea: 0, text: "override" }), { ...ids, idea: 0 });
  for (const idea of [null, -1, 0.5, 20, "1"]) assert.throws(() => readBriefChoice({ ...ids, idea }));
  assert.throws(() => readBriefChoice({ ...ids, recordId: "other" }));
});

test("an active round keeps reviewed context, rejected suggestions and output format in budget", () => {
  const direction = roundDirection() + "\n" + brainstormFields("", "", Array(5).fill('"'.repeat(100)), []).direction;
  assert.ok(direction.length <= VIDEO_BRIEF_FIELD_LIMITS.direction);
  assert.match(direction, /Concept proposal/);
  assert.match(direction, /Avoid these angles/);
});
