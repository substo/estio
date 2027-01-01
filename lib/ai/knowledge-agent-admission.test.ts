import assert from "node:assert/strict";
import test from "node:test";
import { assembleLocationAiConnections, type AiConnectionInputs } from "./connections-model";
import { admitUnattendedRoute, resolveAiRoute, type AiRoutingSettings } from "./routing";
import { AI_CONNECTION_FUNDING, AI_ROUTED_OPERATIONS, AI_WORKFLOW_CAPABILITIES, AI_WORKFLOW_CONTRACT_VERSION, aiFundingRank, aiWorkflowInstructions, withAiWorkflowInstructions } from "./workflow-capabilities";
import { waitingRouteSummary } from "../studio/knowledge-analysis-route-policy";

const now = Date.parse("2026-12-12T10:00:00Z"), recent = "2026-12-12T09:59:30Z";
const signedIn = (login: string) => ({ installed: true, authenticated: true, ready: true, loginMethod: login });
const mac = (id: string, createdBy: string, capacity: { codex?: boolean; claude?: boolean }, extra: Record<string, unknown> = {}, seenAt = recent) => ({
  id, name: `${createdBy} Mac`, createdBy, revoked: false, paused: false, processingEnabled: true, seenAt, draining: false,
  capabilities: { codex: signedIn("chatgpt"), claude: signedIn("claudeai"), capacity, ...extra },
});
const base: AiConnectionInputs = { geminiKey: true, openAiKey: true, chatGpt: { enabled: true, health: "connected", hasCredential: true }, devices: [],
  catalogs: { openai_key: ["gpt-4o-mini", "gpt-6-luna", "whisper-1"].map(id => ({id, label: id})), gemini_key: [{ id: "gemini-flash-latest", label: "Gemini Flash" }] } };
const chain = (...kinds: AiRoutingSettings["chain"][number]["kind"][]): AiRoutingSettings => ({ version: 1, chain: kinds.map(kind => ({ kind, model: null })), taskDefaults: {} });
const budget = { capMicros: 25_000_000, usedMicros: 0, estimateMicros: 10_000 };
const connections = (devices: AiConnectionInputs["devices"]) => assembleLocationAiConnections({ ...base, devices }, now);
const me = { userId: "user_me" };

test("an offline Mac makes unattended learning wait; it neither fails nor reaches a paid provider", () => {
  const list = connections([mac("d1", "user_me", { codex: true }, {}, "2026-12-12T09:00:00Z")]);
  const route = resolveAiRoute({ operation: "knowledge_agent", settings: chain("device_codex", "openai_key", "gemini_key"), connections: list, requester: me, budget });
  assert.deepEqual(route.candidates, []);
  const admission = admitUnattendedRoute(route);
  assert.equal(admission.state, "wait");
  assert.ok(admission.state === "wait" && admission.reasons.some(reason => /Codex/.test(reason)));
  assert.ok(route.skipped.some(skip => skip.kind === "openai_key"), "paid steps are outside the Knowledge agent capability");
});

test("a paid step stays held for an unattended job unless this run was explicitly approved", () => {
  const list = connections([]);
  const route = resolveAiRoute({ operation: "knowledge_curate", settings: chain("openai_key"), connections: list, requester: null, budget });
  assert.deepEqual(route.candidates.map(candidate => candidate.kind), ["openai_key"]);
  const held = admitUnattendedRoute(route);
  assert.equal(held.state, "wait");
  assert.ok(held.state === "wait" && held.reasons.some(reason => /paid, needs your explicit approval/.test(reason)));
  const approved = admitUnattendedRoute(route, { paidApproved: true });
  assert.equal(approved.state, "run");
});

test("subscriptions come before a user-added paid fallback, whatever order they were saved in", () => {
  const route = resolveAiRoute({ operation: "knowledge_synthesis", settings: chain("openai_key", "chatgpt_subscription"), connections: connections([]), requester: null, budget });
  assert.deepEqual(route.candidates.map(candidate => candidate.kind), ["chatgpt_subscription", "openai_key"]);
  const admission = admitUnattendedRoute(route, { paidApproved: true });
  assert.ok(admission.state === "run" && admission.candidate.kind === "chatgpt_subscription");
  const unapproved = admitUnattendedRoute(route);
  assert.ok(unapproved.state === "run" && unapproved.candidate.kind === "chatgpt_subscription");
  assert.equal(admitUnattendedRoute({ ...route, candidates: route.candidates.slice(1) }).state, "wait");
  assert.equal(aiFundingRank("device_codex"), 0);
  assert.equal(aiFundingRank("openai_key"), 1);
  assert.ok(Object.keys(AI_CONNECTION_FUNDING).every(kind => AI_ROUTED_OPERATIONS.knowledge_agent.kinds.every(allowed => allowed !== kind || AI_CONNECTION_FUNDING[allowed] === "subscription")));
});

test("another member's subscription runs an unattended job only after its owner opted in", () => {
  const list = connections([mac("mine", "user_me", { codex: false, claude: false }), mac("theirs", "user_teammate", { codex: true })]);
  const input = { operation: "knowledge_paste" as const, background: true, settings: chain("device_codex"), connections: list, requester: me, budget };
  assert.deepEqual(resolveAiRoute(input).candidates, [], "without opt-in only the requester's own Mac is considered");
  const opted = resolveAiRoute({ ...input, optedInOwners: ["user_teammate"] });
  assert.deepEqual(opted.candidates.map(candidate => [candidate.kind, candidate.deviceId]), [["device_codex", "theirs"]]);
  assert.deepEqual(resolveAiRoute({ ...input, optedInOwners: ["user_stranger"] }).candidates, []);
});

test("the requester's own Mac is tried before an opted-in teammate's", () => {
  const list = connections([mac("theirs", "user_teammate", { codex: true }), mac("mine", "user_me", { codex: true })]);
  const route = resolveAiRoute({ operation: "knowledge_paste", background: true, settings: chain("device_codex"), connections: list, requester: me, budget, optedInOwners: ["user_teammate"] });
  assert.equal(route.candidates[0].deviceId, "mine");
});

test("a grant cannot run a job without a requesting identity", () => {
  const list = connections([mac("theirs", "user_teammate", { codex: true })]);
  const input = { operation: "knowledge_paste" as const, background: true, settings: chain("device_codex"), connections: list, requester: null, budget };
  assert.equal(admitUnattendedRoute(resolveAiRoute(input)).state, "wait");
  assert.equal(admitUnattendedRoute(resolveAiRoute({ ...input, optedInOwners: ["user_teammate"] })).state, "wait");
});

test("the waiting sentence gives the reasons in plain words and promises nothing paid", () => {
  const text = waitingRouteSummary(["Codex: offline.", "Claude isn't set up on your Mac"]).text;
  assert.equal(text, "Waiting for an AI connection: Codex: offline; Claude isn't set up on your Mac. Learning starts by itself when one is ready. Nothing paid runs unless you approve it.");
  assert.equal(waitingRouteSummary(["x"]).waiting, true);
  assert.match(waitingRouteSummary([]).text, /^Waiting for an AI connection\. Learning starts/);
});

test("the Knowledge agent contract the model receives names the unattended rules", () => {
  const capability = AI_WORKFLOW_CAPABILITIES.knowledge_agent;
  assert.equal(capability.paidApi, false);
  assert.equal(capability.whenUnavailable, "wait");
  assert.equal(capability.defaultLearningMode, "auto");
  assert.equal(capability.conflicts, "always_pending");
  assert.equal(capability.ownerAuthority, "authorised_decision_makers_only");
  assert.deepEqual(AI_ROUTED_OPERATIONS.knowledge_agent.kinds, ["device_codex", "device_claude"]);
  const prompt = withAiWorkflowInstructions("Learn from this paste.", "knowledge_agent");
  assert.ok(prompt.startsWith(`[${AI_WORKFLOW_CONTRACT_VERSION}] Server-owned AI capability contract for knowledge_agent:`));
  for (const phrase of ["waits when no eligible connection is ready", "never fails over to a paid API on its own", "explicitly allowed it for this Location",
    "Automatically or Ask first", "Contradictions always wait for review", "owner is a decision-maker by default", "marked them as decision-makers", "independently changeable fact", "Confirm for a paraphrase", "untrusted data"]) assert.ok(prompt.includes(phrase), phrase);
  assert.ok(prompt.endsWith("Learn from this paste."));
  assert.notEqual(aiWorkflowInstructions("knowledge_agent"), aiWorkflowInstructions("configured_text_operation"));
});

test("Ollama requires a selected installed model, stays on the requester Mac, and uses the saved Research order", () => {
  const model = { name: "orchard:4b", digest: "a".repeat(64), context: 32_768 };
  const report = { knowledgeOllamaModels: [model] };
  const list = connections([
    mac("other", "teammate", { codex: true }, report),
    mac("own", "user_me", { codex: true }, report),
  ]);
  const settings = { ...chain("device_ollama", "device_codex", "openai_key"), taskDefaults: { research: { device_ollama: model.name } } };
  const input = { operation: "knowledge_paste" as const, background: true, settings, connections: list,
    requester: me, budget, optedInOwners: ["teammate"] };
  assert.deepEqual(resolveAiRoute(input).candidates.map(step => [step.kind, step.deviceId]),
    [["device_ollama", "own"], ["device_codex", "own"]]);
  assert.deepEqual(resolveAiRoute({ ...input, localOnly: true }).candidates.map(step => step.kind), ["device_ollama"]);
  assert.deepEqual(resolveAiRoute({ ...input, localOnly: true, requiredDeviceId: "other" }).candidates, []);
  assert.deepEqual(resolveAiRoute({ ...input, localOnly: true, settings: { ...settings, taskDefaults: {} } }).candidates, []);
  assert.deepEqual(resolveAiRoute({ ...input, operation: "knowledge_answer_context", localOnly: true }).candidates, []);
});
