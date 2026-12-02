import assert from "node:assert/strict";
import test from "node:test";
import { analysisRouteSummary, CHAT_ROUTE_WORDING } from "./knowledge-analysis-route-policy";

const base = { operation: "knowledge_curate", requested: null, skipped: [], switchReason: null, stopReason: null } as never;
test("names the resolved route in plain words", () => {
  const summary = analysisRouteSummary({ ...(base as object), candidates: [{ kind: "device_codex", model: null, connectionId: "c", paid: false, label: "Codex" }] } as never);
  assert.deepEqual([summary.ready, summary.text], [true, "Analysed by: Codex on your paired Mac (Research in AI settings)"]);
  assert.equal(summary.changeHref, "/settings/ai#ai-task-research");
  assert.equal(analysisRouteSummary({ ...(base as object), candidates: [{ kind: "openai_key", model: "gpt-x", connectionId: "c", paid: true, label: "OpenAI API" }] } as never).text,
    "Analysed by: OpenAI API (paid) · gpt-x (Research in AI settings)");
});
test("warns when nothing is ready", () => {
  const summary = analysisRouteSummary({ ...(base as object), candidates: [], stopReason: "Mac is offline." } as never);
  assert.equal(summary.ready, false);
  assert.match(summary.text, /No AI is ready.*Mac is offline/);
});
test("record chat names the Writing and review family and its anchor", () => {
  const summary = analysisRouteSummary({ ...(base as object), candidates: [{ kind: "device_claude", model: null, connectionId: "c", paid: false, label: "Claude" }] } as never, undefined, CHAT_ROUTE_WORDING);
  assert.equal(summary.text, "Answered by: Claude on your paired Mac (Writing and review in AI settings)");
  assert.equal(summary.changeHref, "/settings/ai#ai-task-text");
  assert.match(analysisRouteSummary({ ...(base as object), candidates: [] } as never, "Offline.", CHAT_ROUTE_WORDING).text, /^No AI is ready to answer this\./);
});
