import assert from "node:assert/strict";
import test from "node:test";
import { assembleLocationAiConnections, toClientConnection, type AiConnectionInputs } from "./connections-model";
import { DEFAULT_AI_ROUTING, aiRoutingSettingsSchema, describeTextRoute, nextAiRoute, readAiRoutingSettings, resolveAiRoute, type AiRoutingSettings } from "./routing";

const now = Date.parse("2026-11-20T10:00:00Z"), recent = "2026-11-20T09:59:30Z";
const signedIn = (login: string) => ({ installed: true, authenticated: true, ready: true, loginMethod: login });
const mac = (id: string, createdBy: string, capacity: { codex?: boolean; claude?: boolean }, extra: Record<string, unknown> = {}) => ({
  id, name: `${createdBy} Mac`, createdBy, revoked: false, paused: false, processingEnabled: true, seenAt: recent, draining: false,
  capabilities: { codex: signedIn("chatgpt"), claude: signedIn("claudeai"), capacity, ...extra },
});
const base: AiConnectionInputs = { geminiKey: true, openAiKey: true, chatGpt: { enabled: true, health: "connected", hasCredential: true }, devices: [],
  catalogs: { openai_key: ["gpt-4o-mini", "gpt-6-luna", "whisper-1"].map(id => ({id, label: id})), gemini_key: [{ id: "gemini-flash-latest", label: "Gemini Flash" }] } };
const chain = (...kinds: AiRoutingSettings["chain"][number]["kind"][]): AiRoutingSettings => ({ version: 1, chain: kinds.map(kind => ({ kind, model: null })), taskDefaults: {} });
const budget = { capMicros: 25_000_000, usedMicros: 0, estimateMicros: 10_000 };
const me = { userId: "user_me" };
const connections = (devices: AiConnectionInputs["devices"], overrides: Partial<AiConnectionInputs> = {}) => assembleLocationAiConnections({ ...base, ...overrides, devices }, now);

test("limit reached on Codex moves to Claude on the same Mac, with the reset time in the switch reason", () => {
  const usage = { codex: { remaining: 0, windows: [{ label: "5h", remaining: 0, resetsAt: "2026-11-20T12:00:00Z" }], at: "2026-11-20T09:58:00Z" } };
  const list = connections([mac("d1", "user_me", { codex: false, claude: true }, { usage })]);
  const codex = list.find(c => c.kind === "device_codex")!;
  assert.equal(codex.status, "limit_reached"); assert.equal(codex.resetsAt, "2026-11-20T12:00:00Z");
  const r = resolveAiRoute({ operation: "knowledge_extract", settings: chain("device_codex", "device_claude", "openai_key"), connections: list, requester: me, budget });
  assert.deepEqual(r.candidates.map(c => c.kind), ["device_claude", "openai_key"]);
  assert.deepEqual(r.requested, { kind: "device_codex", model: null });
  assert.equal(r.switchReason, "Codex limit reached (resets 2026-11-20T12:00:00Z) → Claude");
  assert.equal(r.candidates[0].deviceId, "d1");
});

test("a paid step that the admin did not put in the chain is never used; the stop reason says why", () => {
  const list = connections([mac("d1", "user_me", { codex: false, claude: false })]);
  const r = resolveAiRoute({ operation: "idea_review", settings: chain("device_codex", "device_claude"), connections: list, requester: me, budget });
  assert.equal(r.candidates.length, 0);
  assert.equal(r.stopReason, "Codex: no current subscription allowance confirmed on this Mac; Claude: no current subscription allowance confirmed on this Mac");
  assert.ok(!r.skipped.some(s => s.kind === "openai_key" || s.kind === "gemini_key"));
});

test("paid steps need a monthly cap and room under it", () => {
  const list = connections([]);
  const settings = chain("openai_key");
  assert.equal(resolveAiRoute({ operation: "script_brief", settings, connections: list, requester: me, budget: null }).stopReason, "OpenAI API: no monthly cap set");
  assert.equal(resolveAiRoute({ operation: "script_brief", settings, connections: list, requester: me, budget: { ...budget, usedMicros: 24_995_000 } }).stopReason, "OpenAI API: monthly cap reached");
  assert.deepEqual(resolveAiRoute({ operation: "script_brief", settings, connections: list, requester: me, budget }).candidates.map(c => [c.kind, c.model, c.paid]), [["openai_key", "gpt-6-luna", true]]);
});

test("a teammate's Mac is never used, even when it is the only ready subscription", () => {
  const list = connections([mac("d2", "user_teammate", { codex: true, claude: true })]);
  const r = resolveAiRoute({ operation: "knowledge_extract", settings: chain("device_codex", "device_claude"), connections: list, requester: me, budget });
  assert.deepEqual(r.candidates, []);
  assert.equal(r.stopReason, "Codex isn't set up on your Mac; Claude isn't set up on your Mac");
  // Browser view hides the owner id and marks ownership only for the viewer.
  const client = toClientConnection(list.find(c => c.kind === "device_codex")!, "user_me");
  assert.equal("ownerUserId" in client, false); assert.equal(client.mine, false);
});

test("background work skips personal steps and uses Location-owned connections", () => {
  const list = connections([mac("d1", "user_me", { codex: true, claude: true })]);
  const r = resolveAiRoute({ operation: "crm_text", settings: chain("device_codex", "chatgpt_subscription"), connections: list, requester: null, budget });
  assert.deepEqual(r.candidates.map(c => c.kind), ["chatgpt_subscription"]);
  assert.match(r.skipped[0].reason, /no authorised subscription owner/);
});

test("capability mismatch is skipped: no audio through a text subscription, no hosted ChatGPT for Studio text", () => {
  const list = connections([mac("d1", "user_me", { codex: true, claude: true })]);
  const audio = resolveAiRoute({ operation: "audio_transcription", settings: chain("device_codex", "chatgpt_subscription", "openai_key"), connections: list, requester: me, budget });
  assert.deepEqual(audio.candidates.map(c => c.kind), ["openai_key"]);
  assert.equal(audio.skipped[0].reason, "Codex can't handle audio");
  assert.equal(audio.requested?.kind, "openai_key");
  const studio = resolveAiRoute({ operation: "knowledge_extract", settings: chain("chatgpt_subscription", "device_claude"), connections: list, requester: me, budget });
  assert.deepEqual(studio.candidates.map(c => c.kind), ["device_claude"]);
  assert.equal(studio.skipped[0].reason, "Location ChatGPT isn't supported for knowledge extract");
});

test("an uncertain or started run is never replayed on the next step; a pre-generation limit moves on", () => {
  const list = connections([mac("d1", "user_me", { codex: true, claude: true })]);
  const r = resolveAiRoute({ operation: "knowledge_extract", settings: chain("device_codex", "device_claude", "openai_key"), connections: list, requester: me, budget });
  assert.deepEqual(nextAiRoute(r, "device_codex", { stage: "uncertain", reason: "Codex stopped" }), { next: null, stopReason: "This run already started, so it isn't replayed automatically. Start a new request." });
  assert.equal(nextAiRoute(r, "device_codex", { stage: "started", reason: "Codex stopped" }).next, null);
  const moved = nextAiRoute(r, "device_codex", { stage: "before_generation", reason: "Codex limit reached" });
  assert.equal(moved.next?.kind, "device_claude"); assert.equal("switchReason" in moved && moved.switchReason, "Codex limit reached → Claude");
  assert.equal(nextAiRoute(r, "openai_key", { stage: "before_generation", reason: "OpenAI quota" }).next, null);
});

test("models: task default beats step model; both subscriptions use the Mac-reported list", () => {
  const reported = mac("d1", "user_me", { codex: true, claude: true }, { codex: { ...signedIn("chatgpt"), models: ["gpt-5.5", "gpt-5.5-codex"], modelsCheckedAt: recent }, claude: { ...signedIn("claudeai"), models: ["opus"], modelsCheckedAt: recent } });
  const list = connections([reported]);
  assert.deepEqual(list.find(c => c.kind === "device_codex")!.models.map(m => m.id), ["gpt-5.5", "gpt-5.5-codex"]);
  assert.equal(list.find(c => c.kind === "device_claude")!.modelsSource, "reported");
  const settings: AiRoutingSettings = { version: 1, chain: [{ kind: "device_codex", model: "gpt-5.4" }, { kind: "device_claude", model: "opus" }], taskDefaults: { extraction: { device_codex: "gpt-5.5-codex" } } };
  assert.deepEqual(resolveAiRoute({ operation: "knowledge_extract", settings, connections: list, requester: me, budget }).candidates.map(c => c.model), ["gpt-5.5-codex", "opus"]);
  const r = resolveAiRoute({ operation: "idea_review", settings, connections: list, requester: me, budget });
  assert.deepEqual(r.candidates.map(c => c.kind), ["device_claude"]);
  assert.equal(r.skipped[0].reason, "Codex: model gpt-5.4 isn't available");
});

test("settings validate: unique steps, known kinds, safe model ids; unreadable settings fall back to no-paid default", () => {
  assert.equal(aiRoutingSettingsSchema.safeParse({ chain: [{ kind: "device_codex" }, { kind: "device_codex" }] }).success, false);
  assert.equal(aiRoutingSettingsSchema.safeParse({ chain: [{ kind: "anthropic_key" }] }).success, false);
  assert.equal(aiRoutingSettingsSchema.safeParse({ chain: [{ kind: "openai_key", model: "gpt 5; rm" }] }).success, false);
  assert.deepEqual(readAiRoutingSettings({ chain: [{ kind: "openai_key" }] }).chain, [{ kind: "openai_key", model: null }]);
  assert.equal(readAiRoutingSettings("nonsense"), DEFAULT_AI_ROUTING);
  assert.ok(!DEFAULT_AI_ROUTING.chain.some(s => s.kind === "openai_key" || s.kind === "gemini_key"));
});

test("connection statuses: signed out, offline, paused, no reading", () => {
  const stale = { ...mac("d1", "user_me", { codex: true }), seenAt: "2026-11-20T09:00:00Z" };
  assert.equal(connections([stale]).find(c => c.kind === "device_codex")!.status, "offline");
  assert.equal(connections([{ ...mac("d1", "user_me", { codex: true }), paused: true }]).find(c => c.kind === "device_codex")!.reason, "Paused");
  assert.equal(connections([mac("d1", "user_me", {})]).find(c => c.kind === "device_claude")!.status, "unavailable");
  const out = connections([mac("d1", "user_me", { codex: true }, { codex: { installed: true, authenticated: true, loginMethod: "api_key" } })]);
  assert.equal(out.find(c => c.kind === "device_codex")!.status, "not_connected");
  assert.equal(connections([], { openAiKey: false }).find(c => c.kind === "openai_key")!.status, "not_connected");
});

test("source assist reports the Mac disk block, missing Claude and unsupported hosted ChatGPT separately", () => {
  const device = mac("d1", "user_me", { codex: true }, {
    claude: { installed: false }, processingBlocked: ["low_disk_space"], hardware: { freeDiskGb: 18.2 },
  });
  const result = resolveAiRoute({ operation: "source_assist", settings: chain("device_codex", "device_claude", "chatgpt_subscription"),
    connections: connections([device]), requester: me, budget });
  assert.deepEqual(result.candidates, []);
  assert.match(result.stopReason!, /Codex: low disk space \(18.2 GB free\)/);
  assert.match(result.stopReason!, /Claude isn't set up on your Mac/);
  assert.match(result.stopReason!, /Location ChatGPT isn't supported for source assist/);
});

test("the UI sentence names the route and why Codex was skipped, and a Mac-only order never reaches a paid step", () => {
  const usage = { codex: { remaining: 0, windows: [{ label: "5h", remaining: 0, resetsAt: "2026-11-20T12:00:00Z" }], at: "2026-11-20T09:58:00Z" } };
  const list = connections([mac("d1", "user_me", { codex: false, claude: true }, { usage })]);
  const r = resolveAiRoute({ operation: "script_brief", settings: chain("device_codex", "device_claude"), connections: list, requester: me, budget });
  assert.equal(describeTextRoute(r), "Codex: limit reached. Using Claude on your Mac instead.");
  assert.ok(r.candidates.every(c => !c.paid));
  const ok = resolveAiRoute({ operation: "script_brief", settings: chain("device_codex"), connections: connections([mac("d1", "user_me", { codex: true })]), requester: me, budget });
  assert.equal(describeTextRoute(ok), "Using Codex on your Mac.");
});

test("Curator uses the research model on the authorizing Mac before opt-in paid fallback", () => {
  const list = connections([mac("d1", "user_me", { codex: true, claude: true }, {
    claude: { ...signedIn("claudeai"), models: ["sonnet"], modelsCheckedAt: recent },
  }), mac("d2", "teammate", { codex: true })]);
  const settings = { ...chain("openai_key", "device_claude", "device_codex"), taskDefaults: { research: { device_claude: "sonnet" } } };
  const input = { operation: "knowledge_curate" as const, settings, connections: list, requester: me, budget };
  assert.deepEqual(resolveAiRoute(input).candidates.map(c => [c.kind, c.deviceId, c.model]),
    [["device_claude", "d1", "sonnet"], ["device_codex", "d1", null], ["openai_key", undefined, "gpt-6-luna"]]);
  assert.deepEqual(resolveAiRoute({ ...input, budget: { ...budget, usedMicros: budget.capMicros } }).candidates.map(c => c.kind),
    ["device_claude", "device_codex"]);
  assert.deepEqual(resolveAiRoute({ ...input, requester: null }).candidates, [], "a pinned subscription without an owner cannot trigger paid execution");
  assert.deepEqual(resolveAiRoute({ ...input, settings: DEFAULT_AI_ROUTING }).candidates.map(c => c.kind), ["device_codex", "device_claude"]);
});

test("recorded Knowledge authorization prefers its own Mac before Location connections", () => {
  const settings = chain("openai_key", "device_codex");
  const list = connections([mac("teammate", "user_other", { codex: true }), mac("own", "user_me", { codex: true })]);
  for (const operation of ["knowledge_extract", "knowledge_synthesis"] as const) {
    const route = resolveAiRoute({ operation, settings, connections: list, requester: me, budget, background: true });
    assert.deepEqual(route.candidates.map(c => [c.kind, c.deviceId]), [["device_codex", "own"]]);
    const fallback = resolveAiRoute({ operation, settings, connections: list, requester: null, budget });
    assert.deepEqual(fallback.candidates.map(c => c.kind), ["openai_key"]);
  }
});


test("required-device and local-only evidence cannot fall through to a remote adapter", () => {
  const operation = "knowledge_synthesis" as const;
  const settings = chain("chatgpt_subscription", "device_codex", "openai_key");
  const list = connections([mac("paired", "user_me", { codex: true })]);
  const input = { operation, settings, connections: list, requester: me, budget };
  assert.deepEqual(resolveAiRoute({ ...input, requiredDeviceId: "paired" }).candidates.map(c => c.kind), ["device_codex"]);
  assert.match(resolveAiRoute({ ...input, requiredDeviceId: "different" }).stopReason ?? "", /required device/);
  assert.match(resolveAiRoute({ ...input, localOnly: true }).stopReason ?? "", /local-only evidence/);
});

test("a removed or unknown Mac model holds paid fallback while another subscription can still run", () => {
  for (const kind of ["device_codex", "device_claude"] as const) {
    const other = kind === "device_codex" ? "device_claude" : "device_codex";
    const field = kind === "device_codex" ? "codex" : "claude";
    const auth = signedIn(field === "codex" ? "chatgpt" : "claudeai");
    const settings = chain(kind, "openai_key");
    settings.chain[0].model = "removed";
    for (const models of [[], ["new-model"]]) {
      const current = mac("owner", me.userId, { codex: true, claude: true }, { [field]: { ...auth, models, modelsCheckedAt: recent } });
      const teammate = mac("other", "other", { codex: true, claude: true }, { [field]: { ...auth, models: ["removed"], modelsCheckedAt: recent } });
      const input = { operation: "knowledge_extract" as const, settings, connections: connections([current, teammate]), requester: me, budget };
      const held = resolveAiRoute(input);
      assert.deepEqual(held.candidates, []);
      assert.match(held.stopReason!, /removed/);
      const alternate = resolveAiRoute({ ...input, settings: { ...settings, chain: [...settings.chain, { kind: other, model: null }] } });
      assert.deepEqual(alternate.candidates.map(c => c.kind), [other]);
      assert.equal(resolveAiRoute({ ...input, settings: chain(kind) }).candidates[0]?.model, null);
    }
  }
});
