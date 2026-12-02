import assert from "node:assert/strict";
import { test } from "node:test";
import { AI_WORKFLOW_CONTRACT_VERSION, AI_ROUTED_OPERATIONS } from "../../ai/workflow-capabilities";
import { KNOWLEDGE_TRIAGE_PROMPT, readReviewPreferenceProposal } from "../knowledge-triage-policy";
import { createKnowledgeTriageHandler } from "./knowledge-triage";
import { createLocalTextAdapter } from "./providers";

const job = (payload: Record<string, unknown>) => ({
  id: "fixture-job", location_id: "fixture", kind: "studio.knowledge_triage", lease_token: "fixture", attempts: 1, max_attempts: 1,
  route: { candidates: [{ kind: "device_codex", model: "fixture-model", deviceId: "fixture-mac" }] }, payload,
}) as never;
const context = { signal: new AbortController().signal, workerId: "fixture" };

test("Mac triage runs the Research route with the triage contract and returns only supplied ids", async () => {
  const adapter = createLocalTextAdapter("codex", async request => {
    if (request.args.includes("--version")) return { stdout: "1.2.3", stderr: "" };
    if (request.args.includes("--help")) return { stdout: "--ignore-user-config --ignore-rules --ephemeral --output-schema --json", stderr: "" };
    if (request.args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
    assert.ok(request.input?.includes(AI_WORKFLOW_CONTRACT_VERSION));
    assert.match(request.input ?? "", /knowledge_triage/);
    assert.match(request.input ?? "", /Keep concrete tactics/);
    // Prompt capture: instructions, the owner's rules and the items arrive, framed as untrusted data, with no tools and no approval authority.
    assert.match(request.input ?? "", /Lead with a guarantee/);
    assert.match(request.input ?? "", /untrusted|data/i);
    assert.doesNotMatch(request.input ?? "", /\[redacted\]|api[_ -]?key/i);
    return { stdout: [
      JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify({ decisions: [
        { id: "t1", decision: "keep", reason: "Matches: concrete tactic" }, { id: "t9", decision: "skip", reason: "Unknown id" },
      ] }) } }),
      JSON.stringify({ type: "turn.completed" }),
    ].join("\n"), stderr: "" };
  });
  const handler = createKnowledgeTriageHandler({ adapter: () => adapter, usage: async () => ({}), deviceId: "fixture-mac", enabled: () => true });
  const result = await handler(job({ promptVersion: KNOWLEDGE_TRIAGE_PROMPT, target: "updates",
    items: [{ id: "t1", key: "k", statement: "Lead with a guarantee" }], rules: [{ text: "Keep concrete tactics" }] }), context);
  assert.deepEqual(result, { triageDecisions: [{ id: "t1", decision: "keep", reason: "Matches: concrete tactic" }], provider: "codex", model: "fixture-model" });
});

test("Mac triage rejects an unsupported prompt version or a job without a Mac route", async () => {
  const handler = createKnowledgeTriageHandler({ adapter: () => { throw new Error("must not run"); }, usage: async () => ({}), deviceId: "fixture-mac", enabled: () => true });
  await assert.rejects(handler(job({ promptVersion: "studio.knowledge-triage.v0", items: [{ id: "t1", statement: "x" }], rules: ["y"] }), context));
});

test("triage is a Research-family routed operation that includes the paired Mac", () => {
  assert.equal(AI_ROUTED_OPERATIONS.knowledge_triage.family, "research");
  assert.ok((AI_ROUTED_OPERATIONS.knowledge_triage.kinds as readonly string[]).includes("device_codex"));
});

test("a chat review-preference proposal is bounded JSON only", () => {
  assert.deepEqual(readReviewPreferenceProposal('{"reviewPreferences":["Keep pricing tactics","Skip backstory","Keep pricing tactics"]}'), ["Keep pricing tactics", "Skip backstory"]);
  assert.equal(readReviewPreferenceProposal('{"reviewPreferences":[]}'), null);
  assert.equal(readReviewPreferenceProposal('{"reviewPreferences":["ok rule"],"extra":1}'), null);
  assert.equal(readReviewPreferenceProposal("not json"), null);
});
