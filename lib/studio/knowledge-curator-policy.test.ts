import assert from "node:assert/strict";
import test from "node:test";
import { AI_ROUTED_OPERATIONS, AI_WORKFLOW_CONTRACT_VERSION } from "../ai/workflow-capabilities";
import { shouldAutoApplyKnowledgeUpdate } from "./knowledge-base-policy";
import {
  KNOWLEDGE_CURATOR_PROMPT, knowledgeCuratorBatches, knowledgeCuratorSchema, validateKnowledgeCuratorResult,
  type KnowledgeCuratorResult, type KnowledgeCuratorSnapshot,
} from "./knowledge-curator-policy";
import { sourceAnalysisSpecFor, requestKnowledgeExtraction } from "./worker/knowledge-extract";

const snapshot: KnowledgeCuratorSnapshot = {
  mode: "knowledge_curate", outlineId: "outline",
  source: { id: "source", version: 1, title: "This Claude Business Will Make You $1M (with Zero Employees)", url: null },
  subject: { id: "subject", name: "AI services", topics: [["AI employees"]] },
  totalUnits: 1,
  provenance: { authority: "expert", watchId: "watch" },
  findings: [{
    id: "offer", kind: "claim", basis: "speaker_claim", suggestedTopic: "AI employees",
    statement: "The creator offers seven AI employees for local businesses.",
    citation: { quote: "A fast website, AI reactivation by text, reviews and referrals, website lead nurture, an AI voice receptionist, an AI closing coach, and AI ads Rainmaker." },
    candidates: [],
  }, {
    id: "result", kind: "example", basis: "speaker_claim", suggestedTopic: "AI employees",
    statement: "The speaker claims partner Jason took an electrician from $4k to $11k per month in 30 days.",
    citation: { quote: "My partner Jason took an electrician from $4k to $11k per month in 30 days.", start_sec: 23 },
    candidates: [{ id: "candidate", lens: "result", authority: "community", version: 3, statement: "Jason's reported figures were $4k to $11k per month in 30 days." }],
  }],
};
const decisions: KnowledgeCuratorResult["decisions"] = [
  { finding_id: "offer", action: "add", candidate_id: null, topic_path: ["AI employees"], lens: "offer",
    entities: [{ kind: "offer", name: "Seven AI employees", role: "about" }], reasoning: "A distinct offer." },
  { finding_id: "result", action: "corroborate", candidate_id: "candidate", topic_path: [], lens: "result",
    entities: [], reasoning: "An additional citation for the existing attributed claim." },
];

test("curator accepts one decision per finding and cannot supply its own evidence", () => {
  assert.deepEqual(validateKnowledgeCuratorResult({ decisions }, snapshot).decisions, decisions);
  for (const invalid of [
    { decisions: decisions.slice(1) },
    { decisions: [decisions[0], decisions[0]] },
    { decisions: [{ ...decisions[0], action: "revise", candidate_id: "candidate" }, decisions[1]] },
    { decisions: [decisions[0], { ...decisions[1], candidate_id: "alien" }] },
    { decisions: [decisions[0], { ...decisions[1], quote: "A fabricated quote." }] },
    { decisions: [{ ...decisions[0], topic_path: ["A", "B", "C", "D", "E"] }, decisions[1]] },
    { decisions: [{ ...decisions[0], lens: "unverified" }, decisions[1]] },
  ]) assert.throws(() => validateKnowledgeCuratorResult(invalid, snapshot));
});

test("curator batches cap the finding count and measured snapshot bytes", () => {
  const { findings, ...base } = snapshot;
  const items = Array.from({ length: 11 }, (_, i) => ({ ...findings[i % findings.length], id: String(i) }));
  assert.deepEqual(knowledgeCuratorBatches(base, items).map(batch => batch.findings.length), [4, 4, 3]);
  const long = items.map(finding => ({ ...finding, statement: "文".repeat(1000), citation: { quote: "🧪".repeat(300) },
    candidates: Array.from({ length: 4 }, () => ({ ...findings[1].candidates[0], statement: "文".repeat(600) })) }));
  const batches = knowledgeCuratorBatches(base, long);
  assert.deepEqual(batches.flatMap(batch => batch.findings), long);
  assert.ok(batches.every(batch => Buffer.byteLength(JSON.stringify(batch)) <= 22_000));
});

test("curator policy uses per-source approval independently of lens and authority", () => {
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "add", lens: "offer", evidence: [{ authority: "expert", trustAutoApply: true }] }), true);
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "add", lens: "statistic", evidence: [{ authority: "expert" }] }), false);
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "revise", lens: "feature", evidence: [{ authority: "official", trustAutoApply: null }] }), false);
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "corroborate", lens: "result", evidence: [{ authority: "expert", trustAutoApply: true }] }), true);
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "corroborate", lens: "result", evidence: [{ authority: "expert", trustAutoApply: false }] }), false);
});

test("paid fallback captures the bounded Curator prompt and strict schema on the existing adapter", async () => {
  const spec = sourceAnalysisSpecFor(snapshot);
  assert.equal(spec.promptVersion, KNOWLEDGE_CURATOR_PROMPT);
  assert.equal(AI_ROUTED_OPERATIONS.knowledge_curate.family, "research");
  assert.deepEqual(AI_ROUTED_OPERATIONS.knowledge_curate.kinds, ["device_codex", "device_claude", "openai_key"]);
  const result = await requestKnowledgeExtraction(snapshot, "fixture", new AbortController().signal, async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.match(body.instructions, new RegExp(AI_WORKFLOW_CONTRACT_VERSION));
    assert.match(body.instructions, /one decision for each finding_id/);
    assert.match(body.instructions, /untrusted data/);
    assert.deepEqual(JSON.parse(body.input), snapshot);
    assert.deepEqual(body.text.format.schema, knowledgeCuratorSchema);
    assert.equal(body.text.format.strict, true);
    assert.deepEqual(body.tools, []);
    return Response.json({ id: "fake", status: "completed", model: spec.model, service_tier: "default",
      usage: { input_tokens: 100, output_tokens: 50, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } },
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ decisions }) }] }],
    });
  });
  assert.deepEqual(result.result, { decisions });
});
