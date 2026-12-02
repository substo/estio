import assert from "node:assert/strict";
import test from "node:test";
import { analysisRouteSummary } from "./knowledge-analysis-route-policy";

const base = { operation: "knowledge_curate", requested: null, skipped: [], switchReason: null, stopReason: null } as never;
test("names the resolved route in plain words", () => {
  const summary = analysisRouteSummary({ ...(base as object), candidates: [{ kind: "device_codex", model: null, connectionId: "c", paid: false, label: "Codex" }] } as never);
  assert.deepEqual([summary.ready, summary.text], [true, "Analysed by: Codex on your paired Mac (Research in AI settings)"]);
  assert.equal(analysisRouteSummary({ ...(base as object), candidates: [{ kind: "openai_key", model: "gpt-x", connectionId: "c", paid: true, label: "OpenAI API" }] } as never).text,
    "Analysed by: OpenAI API (paid) · gpt-x (Research in AI settings)");
});
test("warns when nothing is ready", () => {
  const summary = analysisRouteSummary({ ...(base as object), candidates: [], stopReason: "Mac is offline." } as never);
  assert.equal(summary.ready, false);
  assert.match(summary.text, /No AI is ready.*Mac is offline/);
});
