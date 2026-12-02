import assert from "node:assert/strict";
import test from "node:test";
import { matchesTriageFilter, readRulesResult, readTriageDecisions, splitTriageDescription, triageCounts, type AgentTriageMap } from "./knowledge-triage-policy";

const agent: AgentTriageMap = {
  a: { decision: "keep", reason: "offers", confirmed: false }, b: { decision: "skip", reason: "backstory", confirmed: false },
  c: { decision: "keep", reason: "offers", confirmed: true }, d: { decision: "skip", reason: "backstory", confirmed: false },
};
test("filters separate agent suggestions from the owner's own decisions", () => {
  const own = { c: "kept" as const, d: "kept" as const };
  assert.deepEqual(triageCounts(["a", "b", "c", "d", "e"], own, agent), { agentKept: 1, agentSkipped: 1, needsYou: 3, keptByMe: 2 });
  assert.equal(matchesTriageFilter("agentSkipped", "d", own, agent), false);
  assert.equal(matchesTriageFilter("needsYou", "e", own, agent), true);
});
test("ignores unknown or repeated model decisions and trims reasons", () => {
  const out = readTriageDecisions({ decisions: [{ id: "a", decision: "keep", reason: " ok\n" }, { id: "zzz", decision: "skip", reason: "x" }, { id: "a", decision: "skip", reason: "y" }] }, ["a", "b"]);
  assert.deepEqual(out, [{ id: "a", decision: "keep", reason: "ok" }]);
  assert.throws(() => readTriageDecisions({ decisions: [{ id: "a", decision: "approve", reason: "x" }] }, ["a"]));
});
test("splits a description into rules and validates model rules", () => {
  assert.deepEqual(splitTriageDescription("Keep concrete tactics and numbers about offers; skip founder backstory.\n- Skip generic motivation"),
    ["Keep concrete tactics and numbers about offers", "skip founder backstory.", "Skip generic motivation"]);
  assert.deepEqual(readRulesResult({ rules: ["Keep numbers", "Keep numbers"] }), ["Keep numbers"]);
});
