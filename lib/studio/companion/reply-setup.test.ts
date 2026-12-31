import test from "node:test";
import assert from "node:assert/strict";
import { AI_DEVICE_ADAPTERS, AI_ROUTED_OPERATIONS, AI_WORKFLOW_CONTRACT_VERSION } from "../../ai/workflow-capabilities";
import { applyDetailsPatch } from "../../business-profile/patch";
import { readDeviceCommand, safeDeviceCapabilities } from "../devices-policy";
import { replyStart, reviewedReplyProfile, stockReplyCase, replyPrompt } from "../reply-device-policy";
import { createDeviceStudioQueue } from "./http-queue";
import { createLocalTextAdapter } from "./providers";
import { createReplySetupHandler } from "./reply-setup";

const id = "49999999-0999-4000-8999-999999999991";
const deviceId = "49999999-0999-4000-8999-999999999992";
const context = { workerId: "mac:fixture", signal: new AbortController().signal };
const base = { requestId: id, operation: "style", consent: true, promptVersion: replyPrompt, app: "estio",
  deviceId, configVersion: 3, profileVersion: 2, rulesVersion: 1, routingVersion: 1,
  profile: { tone: "Brief" }, sampleId: "product_help", provider: "codex", model: "fixture-model",
  expiresAt: new Date(Date.now() + 240_000).toISOString() };
const job = { id, kind: "studio.reply_setup", device_id: deviceId, location_id: "fixture-location",
  created_by_clerk_user_id: "fixture-owner", attempts: 1, max_attempts: 1, lease_token: id,
  lease_expires_at: new Date(Date.now() + 120_000).toISOString(), payload: base };
const common = { deviceId, enabled: () => true, configVersion: () => 3, usage: async () => ({}) };

test("only explicit device operations accept the consented profile subset and a fixed stock case", () => {
  const submitted = { requestId: id, token: "a".repeat(64), operation: "style", consent: true };
  assert.ok(replyStart.safeParse(submitted).success);
  for (const extra of [{ sample: "customer" }, { profile: { tone: "raw" } }, { consent: false }, { operation: "crm_text" }])
    assert.equal(replyStart.safeParse({ ...submitted, ...extra }).success, false);
  assert.equal(AI_DEVICE_ADAPTERS.crm_text, undefined);
  assert.deepEqual(AI_ROUTED_OPERATIONS.reply_device_rehearsal.kinds, ["device_codex", "device_claude"]);
  const profile = applyDetailsPatch(null, { summary: "Fictional studio", audience: "Teams", email: "private@example.test" }, "owner");
  if (profile.identity?.summary) profile.identity.summary.confirmedAt = null;
  assert.deepEqual(reviewedReplyProfile(profile), { audience: "Teams" });
  assert.equal(safeDeviceCapabilities({ replySetupVersion: 2 }).replySetupVersion, undefined);
  assert.equal(safeDeviceCapabilities({ replySetupVersion: 1 }).replySetupVersion, 1);
});

for (const provider of ["codex", "claude"] as const) for (const operation of ["style", "rehearsal"] as const) {
  test(provider + " " + operation + " captures isolated native prompt and versioned HTTP claims and results", async () => {
    const app = provider === "codex" ? "estio" : "substo";
    const payload = { ...base, provider, operation, app, profile: { tone: "Brief", savedStyle: "Use short sentences" } };
    const output = { ...(operation === "style" ? { style: "Start with one question." } : {}), example: "Which step?" };
    const adapter = createLocalTextAdapter(provider, async request => {
      if (request.args[0] === "--version") return { stdout: "1.2.3", stderr: "" };
      if (request.args.includes("--help")) return { stdout: "--ignore-user-config --ignore-rules --ephemeral --output-schema --json --safe-mode --restricted --tools --strict-mcp-config --json-schema --no-session-persistence", stderr: "" };
      if (request.args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
      if (request.args[0] === "auth") return { stdout: '{"loggedIn":true,"authMethod":"claude.ai"}', stderr: "" };
      const prompt = request.input!;
      assert.ok(prompt.includes(AI_WORKFLOW_CONTRACT_VERSION));
      assert.ok(prompt.includes("reply_device_" + operation));
      assert.ok(prompt.includes(stockReplyCase(app, "product").sample));
      assert.ok(prompt.includes("Use short sentences"));
      assert.doesNotMatch(prompt, /fixture-owner|fixture-location|49999999/);
      if (provider === "codex") assert.ok(request.args.includes('web_search="disabled"'));
      else assert.equal(request.args[request.args.indexOf("--tools") + 1], "");
      const events = provider === "codex" ? [{ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(output) } }, { type: "turn.completed" }]
        : [{ type: "result", subtype: "success", is_error: false, structured_output: output }];
      return { stdout: events.map(value => JSON.stringify(value)).join("\n"), stderr: "" };
    });
    const calls: string[] = [];
    const queue = createDeviceStudioQueue({ origin: "https://example.test", token: "studio_device_" + "b".repeat(43) }, {
      replySetupVersion: 1, textReady: () => true, fetcher: async (url, init) => {
        const name = String(url).split("/").at(-1)! as "claim_scheduled" | "extend" | "complete";
        calls.push(name);
        const body = readDeviceCommand(name, JSON.parse(String(init?.body)));
        assert.equal(body.replySetupVersion, 1);
        return Response.json({ ok: true, data: name === "claim_scheduled" ? { jobs: [{ ...job, payload }], maintenanceAllowed: false } : true });
      },
    });
    const [claimed] = await queue.claim(context.workerId, 1, 120, "normal");
    await queue.extend(id, context.workerId, 120, id);
    const result = await createReplySetupHandler({ ...common, adapter: () => adapter })(claimed, context);
    assert.deepEqual(result.output, output);
    assert.equal(await queue.complete(id, context.workerId, result, id), true);
    assert.deepEqual(calls, ["claim_scheduled", "extend", "complete"]);
    assert.throws(() => readDeviceCommand("complete", { jobId: id, leaseToken: id, workerId: context.workerId,
      result: { ...result, output: { ...output, send: true } } }));
  });
}

test("no arbitrary case, stale binding, replay, or second provider after uncertain generation", async () => {
  const attempts: string[] = [];
  const handler = createReplySetupHandler({ ...common, adapter: provider => ({
    provider, readiness: async () => ({ installed: true, authenticated: true, ready: true, models: [], loginMethod: "chatgpt" }),
    generate: async () => { attempts.push(provider); throw new Error("transport lost"); },
  }) });
  for (const extra of [{ sample: "customer marker" }, { sampleId: "custom" }, { configVersion: 2 }, { consent: false },
    { profile: { instructions: "private" } }, { expiresAt: new Date(0).toISOString() }, { promptVersion: "legacy" }])
    await assert.rejects(handler({ ...job, payload: { ...base, ...extra } }, context));
  await assert.rejects(handler({ ...job, attempts: 2 }, context));
  await assert.rejects(handler({ ...job, device_id: id }, context));
  assert.deepEqual(attempts, []);
  await assert.rejects(handler(job, context), { code: "reply_outcome_unknown", retryable: false });
  assert.deepEqual(attempts, ["codex"]);
});
