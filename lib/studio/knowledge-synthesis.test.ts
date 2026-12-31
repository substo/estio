import assert from "node:assert/strict";
import test from "node:test";
import { aiWorkflowInstructions, AI_ROUTED_OPERATIONS } from "../ai/workflow-capabilities";
import { resolveAiRoute, readAiRoutingSettings } from "../ai/routing";
import {
  KNOWLEDGE_SYNTHESIS_PROMPT, synthesisInstructions, synthesisSchema, validateSynthesisOutput, type SynthesisSnapshot,
} from "./knowledge-synthesis-policy";

const own = "10000000-0000-4000-8000-000000000001";
const nested = "10000000-0000-4000-8000-000000000002";
const foreign = "10000000-0000-4000-8000-000000000003";
const snapshot: SynthesisSnapshot = {
  mode: "knowledge_synthesis",
  topic: { id: own, name: "Imports" },
  takeaways: [{ id: own, statement: "Imports spreadsheets", lens: "feature", kind: "claim", authority: "official",
    entities: ["Platform"], evidenceCount: 2, sourceCount: 1, unverifiedSpeakerClaim: false }],
  children: [{ id: foreign, name: "File formats", claims: [`- It supports CSV [t:${nested}].`] }],
  coverage: { totalTakeaways: 2, includedTakeaways: 1, clippedStatements: 0, totalChildren: 1, includedChildren: 1, omittedChildCitations: 0 },
};
const output = {
  headline: "Spreadsheet imports support CSV",
  summary: "Import spreadsheets using CSV.",
  brief: `## Feature\n- The platform imports spreadsheets [t:${own}].\n- It supports CSV [t:${nested}].`,
  cited_insight_ids: [own, nested],
};

test("one prompt covers all layers, bounded coverage and unverified claims", () => {
  assert.equal(KNOWLEDGE_SYNTHESIS_PROMPT, "studio.knowledge-synthesize.v2");
  assert.match(synthesisInstructions, /L2.*L3.*L4/);
  assert.match(synthesisInstructions, /Attribute unverified speaker claims/);
  assert.match(synthesisInstructions, /omitted or clipped input/);
  assert.match(synthesisInstructions, /untrusted evidence/);
  assert.match(aiWorkflowInstructions("knowledge_synthesis"), /pinned owner text/);
  assert.deepEqual(synthesisSchema.required, ["headline", "summary", "brief", "cited_insight_ids"]);
  assert.equal(AI_ROUTED_OPERATIONS.knowledge_synthesis.family, "summaries");
});

test("strict synthesis validator preserves the result and rejects new, missing, duplicate and uncited claims", () => {
  assert.equal(validateSynthesisOutput(output, snapshot), output);
  for (const invalid of [
    { ...output, extra: true },
    { ...output, headline: "h".repeat(121) },
    { ...output, summary: "s".repeat(601) },
    { ...output, summary: "Two\nparagraphs" },
    { ...output, headline: " Trim me" },
    { ...output, brief: `## Feature\n- An uncited claim. CSV works [t:${own}] [t:${nested}].` },
    { ...output, brief: output.brief.replace(own, foreign), cited_insight_ids: [foreign, nested] },
    { ...output, brief: output.brief.replace("[t:", "[T:") },
    { ...output, cited_insight_ids: [own] },
    { ...output, cited_insight_ids: [own, nested, nested] },
    { ...output, cited_insight_ids: [own, nested, foreign] },
    { ...output, brief: `${output.brief}\n\n## Pricing` },
    { ...output, brief: output.brief.replace("## Feature", "## CSV requires a paid subscription") },
  ]) assert.throws(() => validateSynthesisOutput(invalid, snapshot), /Invalid Knowledge synthesis result/);
});

test("background skips personal devices and applies the Location summaries model", () => {
  const settings = readAiRoutingSettings({ version: 1, chain: [
    { kind: "device_codex" }, { kind: "chatgpt_subscription", model: "chain-model" }, { kind: "openai_key" },
  ], taskDefaults: { summaries: { chatgpt_subscription: "summary-model" } } });
  const result = resolveAiRoute({
    operation: "knowledge_synthesis", settings, requester: null, background: true, budget: null,
    connections: [{ id: "device_codex:mac", kind: "device_codex", scope: "device", label: "Codex", status: "ready",
      deviceId: "mac", ownerUserId: "other-member", paid: false, models: [], modelsSource: "reported", defaultModel: null },
    { id: "hosted", kind: "chatgpt_subscription", scope: "location", label: "ChatGPT", status: "ready",
      paid: false, models: [{ id: "summary-model", label: "Summary" }], modelsSource: "catalog", defaultModel: null }],
  });
  assert.deepEqual(result.candidates.map(c => [c.kind, c.model]), [["chatgpt_subscription", "summary-model"]]);
  assert.match(result.skipped.find(s => s.kind === "device_codex")?.reason ?? "", /no authorised subscription owner/);
  assert.match(result.skipped.find(s => s.kind === "openai_key")?.reason ?? "", /explicit approval to spend/);
});
