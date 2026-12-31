import test from "node:test";
import assert from "node:assert/strict";
import { applyDetailsPatch } from "../business-profile/patch";
import { replyTones } from "../conversations/reply-rules";
import { stockReplyCase } from "./reply-device-policy";

test("admin offer, consent, request and result remain scoped to the current account and reviewed input", async t => {
  function stub(path: string, exports: object) {
    const key = require.resolve(path);
    const previous = require.cache[key];
    require.cache[key] = { exports, loaded: true } as NodeModule;
    t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
  }
  const enabled = process.env.STUDIO_REPLY_DEVICE_OPERATIONS;
  const adapters = process.env.STUDIO_REPLY_SETUP_ADAPTERS;
  t.after(() => {
    if (enabled === undefined) delete process.env.STUDIO_REPLY_DEVICE_OPERATIONS;
    else process.env.STUDIO_REPLY_DEVICE_OPERATIONS = enabled;
    if (adapters === undefined) delete process.env.STUDIO_REPLY_SETUP_ADAPTERS;
    else process.env.STUDIO_REPLY_SETUP_ADAPTERS = adapters;
  });
  const active = { user: { id: "local", clerkId: "owner" }, status: "authorized", role: "ADMIN",
    location: { id: "fixture", authRealm: "estio" } };
  const studio = { app: "estio", locationId: "fixture", role: "ADMIN", userId: "owner" };
  let actor = false;
  const deviceId = "e9ff0aec-2344-45f1-bd2a-41024a0cc915";
  const requestId = "fdfb5132-c5c2-4719-8e9c-ec9fd95772d1";
  const route = { kind: "device_codex", deviceId, model: "fixture", label: "Codex", paid: false };
  const business = { version: 3, profile: applyDetailsPatch(null, { summary: "Fictional studio", email: "private@example.test" }, "owner") };
  const rules = { version: 4, payload: { enabled: true, disabledSkills: [] as string[], setup: { role: "product" }, style: "CUSTOMER_MARKER", instructions: { a: "CUSTOMER_MARKER" } } };
  const calls: Array<{ p_payload: Record<string, unknown>; p_user: string; p_local_user: string; p_enabled: unknown }> = [];
  let version = 1;
  let ready = true;
  let completed = false;
  stub("server-only", {});
  stub("@clerk/nextjs/server", { auth: async () => ({ userId: "owner", actor }) });
  stub("@/lib/auth/active-location", { resolveActiveLocation: async () => active });
  stub("@/lib/auth/crm-action-guard", { assertCrmActionAllowed: async () => {} });
  stub("./access", { getStudioAccess: async () => studio });
  stub("../ai/location-ai-route", { resolveLocationAiRoute: async () => ({ candidates: [route, { ...route, kind: "device_claude" }] }) });
  stub("../ai/routing-store", { readLocationAiRouting: async () => ({ version: 5 }) });
  stub("../business-profile/service", { getBusinessProfile: async () => business });
  stub("../conversations/reply-guidance", { readReplyRules: async () => rules });
  stub("./studio-db", { studioDb: {
    one: async () => ready ? { config_version: 2, access: ["grant", version], approved: rules.payload.style === "Brief" } : null,
    call: async (_fn: string, args: typeof calls[number]) => {
      calls.push(args);
      if (!completed) return { status: "queued" };
      return { status: "succeeded", result: { requestId, replySetupVersion: 1, promptVersion: "conversations.setup.v1",
        operation: "style", output: { style: "Brief", example: "Which step?" }, executionUsage: {
          provider: "codex", model: "fixture", funding: "subscription", elapsedMs: 200, inputTokens: 10, outputTokens: 5, cachedTokens: 0,
        } } };
    },
  } });
  const actions = require("../../app/(main)/settings/conversations/device-actions") as typeof import("../../app/(main)/settings/conversations/device-actions");
  const offer = () => actions.getReplyDeviceOffer("fixture");
  delete process.env.STUDIO_REPLY_DEVICE_OPERATIONS;
  process.env.STUDIO_REPLY_SETUP_ADAPTERS = "estio/codex";
  assert.equal(await offer(), null);
  process.env.STUDIO_REPLY_DEVICE_OPERATIONS = "style,rehearsal";
  delete process.env.STUDIO_REPLY_SETUP_ADAPTERS;
  assert.equal(await offer(), null);
  process.env.STUDIO_REPLY_SETUP_ADAPTERS = "substo/codex,estio/claude,estio/codex-extra";
  assert.equal(await offer(), null, "never switch to an enabled fallback");
  process.env.STUDIO_REPLY_SETUP_ADAPTERS = "estio/codex";
  ready = false;
  assert.equal(await offer(), null);
  ready = true;
  rules.payload.disabledSkills.push("product_help");
  assert.equal(await offer(), null);
  rules.payload.disabledSkills.length = 0;
  rules.payload.setup.role = "other";
  assert.equal(await offer(), null);
  rules.payload.setup.role = "product";
  const original = await offer();
  assert.ok(original);
  assert.deepEqual(original.profile, { business: "Fictional studio" });
  assert.equal(original.sample, stockReplyCase("estio", "product").sample);
  const input = { requestId, token: original.token, operation: "style", consent: true } as const;
  const start = () => actions.startReplyDeviceRequest("fixture", input);
  version++;
  assert.equal((await start()).status, "failed", "restoring access requires a new review");
  version--;
  process.env.STUDIO_REPLY_SETUP_ADAPTERS = "estio/claude";
  assert.equal((await start()).status, "failed");
  process.env.STUDIO_REPLY_SETUP_ADAPTERS = "estio/codex";
  // A valid setup token grants no access to live CRM input, even on a paired machine.
  for (const field of ["contactId", "conversationId", "messages", "enquiry", "dealId", "translation", "sample", "prompt"]) {
    assert.equal((await actions.startReplyDeviceRequest("fixture", { ...input, [field]: "PRIVATE_MARKER" })).status, "failed");
  }
  assert.equal(calls.length, 0);
  actor = true;
  assert.equal(await offer(), null);
  actor = false;
  active.user.clerkId = "other";
  assert.equal((await start()).status, "failed");
  active.user.clerkId = "owner";
  business.version++;
  assert.equal((await start()).status, "failed");
  business.version--;
  studio.app = active.location.authRealm = "substo";
  assert.equal(await offer(), null);
  process.env.STUDIO_REPLY_SETUP_ADAPTERS = "estio/codex,substo/codex";
  assert.equal((await start()).status, "failed");
  assert.equal(calls.length, 0);
  for (const app of ["estio", "substo"]) {
    studio.app = active.location.authRealm = app;
    for (const { style } of replyTones) {
      rules.payload.style = style;
      const preview = await offer();
      assert.equal(preview?.profile.savedStyle, style);
      rules.payload.style += " CUSTOMER_MARKER";
      const changed = await offer();
      assert.ok(changed && !("savedStyle" in changed.profile));
      assert.notEqual(changed.token, preview?.token);
      assert.equal((await actions.startReplyDeviceRequest("fixture", { ...input, token: preview!.token, operation: "rehearsal" })).status, "failed");
    }
  }
  assert.equal(calls.length, 0);
  rules.payload.style = "CUSTOMER_MARKER";
  const current = await offer();
  assert.ok(current);
  assert.equal(current.sample, stockReplyCase("substo", "product").sample);
  assert.equal((await actions.startReplyDeviceRequest("fixture", { ...input, token: current.token })).status, "queued");
  assert.equal(calls[0].p_user, "owner");
  assert.equal(calls[0].p_local_user, "local");
  assert.deepEqual(calls[0].p_payload.access, ["grant", 1]);
  assert.deepEqual(calls[0].p_enabled, { operations: ["style", "rehearsal"], adapters: ["substo/codex"] });
  assert.doesNotMatch(JSON.stringify(calls[0].p_payload), /CUSTOMER_MARKER|private@example|instructions|fixture-location/);
  completed = true;
  active.role = "MEMBER";
  assert.equal((await actions.readReplyDeviceRequest("fixture", requestId)).status, "failed");
  active.role = "ADMIN";
  const result = await actions.readReplyDeviceRequest("fixture", requestId);
  assert.equal(result.style, "Brief");
  assert.equal(rules.payload.style, "CUSTOMER_MARKER");
  rules.payload.style = result.style!;
  rules.version++;
  assert.equal((await offer())?.profile.savedStyle, "Brief");
});
