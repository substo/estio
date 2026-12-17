import assert from "node:assert/strict";
import { test } from "node:test";
import { conceptsFromAnswer, suggestKnowledgeScopes, type VideoKnowledgeSelection } from "./video-knowledge-scope";

const block = (title: string, text = "") => ({ title, text, refs: [] });
const concepts: VideoKnowledgeSelection["concepts"] = [
  { title: "Orchard layout", steps: 0 },
  { ...block("Moisture check"), kind: "method", steps: [block("Test café soil"), block("Adjust irrigation")],
    details: [block("Rain exception", "Wait until the muddy ground dries.")] },
  { title: "Orchard tools", steps: 2 },
];

test("a step, supporting condition or workflow points to complete original choices", () => {
  for (const [intent, reason] of [
    ["Could you keep how to adjust irrigation?", "Adjust irrigation"],
    ["The workflow for irrigation", "Adjust irrigation"],
    ["Show me the CAFE\u0301 soil test", "Test café soil"],
    ["What about muddy ground?", "Rain exception"],
    ["Save the method", "method"],
  ]) {
    assert.deepEqual(suggestKnowledgeScopes(intent, concepts).map(({ scope, reason }) => ({ scope, reason })), [{ scope: 1, reason }]);
  }
  assert.deepEqual(suggestKnowledgeScopes("Use AI for SEO", [{ title: "AI for SEO", steps: 0 }]).map(match => match.scope), [0]);
  assert.deepEqual(suggestKnowledgeScopes("workflow", concepts).map(match => match.scope), [1, 2]);
  assert.deepEqual(suggestKnowledgeScopes("orchard", concepts).map(match => match.scope), [0, 2]);
  assert.deepEqual(suggestKnowledgeScopes("orchard tools", concepts).map(match => match.scope), [2]);
});

test("a draft cannot invent a method, restore a previous choice or implicitly broaden sharing", () => {
  for (const intent of ["", "  ", "which part of this video?", "pick the citrus advice", "video video"]) {
    assert.deepEqual(suggestKnowledgeScopes(intent, concepts), []);
  }
  assert.deepEqual(suggestKnowledgeScopes("adjust irrigation", []), []);
  assert.deepEqual(suggestKnowledgeScopes("the whole video", [{ title: "Video retention", steps: 2 }]).map(match => match.scope), ["video"]);
  for (const intent of ["the whole video", "Please compare the full transcript", "Include slide text"]) {
    assert.deepEqual(suggestKnowledgeScopes(intent, concepts).map(match => match.scope), ["video"]);
  }
});

test("an Ask AI quote points to the enclosing method only for this current read", () => {
  const selection: VideoKnowledgeSelection = {
    outlineId: "read", synthesisId: "organized", concepts: [{ ...block("Moisture test"), kind: "method",
      steps: [{ ...block("Inspect roots"), refs: ["condition"] }], details: [] }],
    citations: { condition: { quote: "Inspect damp roots after rain", start: 5, end: 9, type: "speech", index: 4, startChar: null } },
  };
  const answer: import("./source-assist").SourceAssistRun = {
    id: "turn", sourceId: "source", status: "done", error: null, provider: "fixture", model: "fixture", intent: "discuss",
    message: "What happens during a storm?", stale: false, selectedOutline: "read", citedAt: { a: 6 },
    result: { reply: "Check drainage.", note: null, relatedQuery: null, limitations: [], ideaTitle: null, ideaConcept: null,
      citations: [{ unitId: "a", quote: "damp roots" }] },
    citationUnits: { a: { unitIndex: 4, evidenceType: "speech", startSeconds: 6, endSeconds: 7 } },
    evidence: { kind: "selection", selected: 1, total: 1 },
  };
  assert.deepEqual(conceptsFromAnswer("source", selection, answer).map(m => m.scope), [0]);
  const mismatches: Partial<typeof answer>[] = [{ stale: true }, { sourceId: "other" }, { selectedOutline: "old" }, { citationUnits: {} },
    { citationUnits: { a: { ...answer.citationUnits.a, startSeconds: 13 } } }];
  for (const mismatch of mismatches) {
    assert.deepEqual(conceptsFromAnswer("source", selection, { ...answer, ...mismatch }), []);
  }
});
