import assert from "node:assert/strict";
import { test } from "node:test";
import { suggestKnowledgeScopes, type VideoKnowledgeSelection } from "./video-knowledge-scope";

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
