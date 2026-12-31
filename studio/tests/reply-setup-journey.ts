// Run through scripts/test-studio-ai-routing.sh --reply-setup. Only --use-subscription
// can launch Codex (two fictional requests per edition). No HTTP or paid routes.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { applyDetailsPatch } from "@/lib/business-profile/patch";
import { defaultReplyRules } from "@/lib/conversations/reply-rules";
import { createDeviceStudioQueue } from "@/lib/studio/companion/http-queue";
import { readNativeUsage } from "@/lib/studio/companion/native-usage";
import { runNativeProcess } from "@/lib/studio/companion/process";
import { createLocalTextAdapter } from "@/lib/studio/companion/providers";
import { createReplySetupHandler } from "@/lib/studio/companion/reply-setup";
import { defaultDeviceConfig, readDeviceCommand } from "@/lib/studio/devices-policy";
import { replyCompletion, stockReplyCase } from "@/lib/studio/reply-device-policy";

const native = process.argv[2] === "--use-subscription";
assert.deepEqual(process.argv.slice(2), native ? ["--use-subscription"] : []);
assert.equal(process.env.NODE_ENV, "test");
assert.match(process.env.REPLY_SOCKET ?? "", /^\/tmp\/estio-studio-test\.\w{6}\/socket$/);
const db = new PrismaClient({ datasourceUrl: "postgresql://studio_test@localhost:55439/postgres?host=" + process.env.REPLY_SOCKET });
global.fetch = async () => { throw Error("Unexpected network request"); };
function stub(name: string, exports: object) {
  require.cache[require.resolve(name)] = { exports, loaded: true } as NodeModule;
}

let app: "estio" | "substo", locationId: string, deviceId: string;
const owner = "fixture-owner";
const profile = () => app === "estio"
  ? { business: "Fictional home rentals agency", audience: "Renters", tone: "Short and calm. No greeting." }
  : { business: "Fictional cooking channel", audience: "Potential partners", tone: "Warm, concise. Open with Thanks." };

stub("server-only", {});
stub("@/lib/db", { __esModule: true, default: db });
stub("@clerk/nextjs/server", { auth: async () => ({ userId: owner }) });
stub("@/lib/auth/crm-action-guard", { assertCrmActionAllowed: async () => {} });
stub("@/lib/auth/active-location", { resolveActiveLocation: async () => ({
  location: { id: locationId, authRealm: app }, status: "authorized", role: "ADMIN",
  user: { id: app + ":" + owner, clerkId: owner },
}) });
stub("@/lib/studio/paid-workspace", { requireOwnStudioCommandLocation: async () => ({ app, locationId, userId: owner, role: "ADMIN" }) });
stub("@/lib/studio/access", { getStudioAccess: async () => ({ app, locationId, userId: owner, role: "ADMIN" }) });
stub("@/lib/business-profile/service", { getBusinessProfile: async () => ({
  version: 0, profile: applyDetailsPatch(null, {
    summary: profile().business, audience: profile().audience, voice: { tone: profile().tone }, email: "private@example.test",
  }, owner),
}) });
stub("@/lib/settings/service", { settingsService: {
  hasSecret: async () => false,
  getDocument: async ({ scopeId, domain }: { scopeId: string; domain: string }) =>
    (await db.$queryRaw`SELECT version,payload FROM public.settings_documents
      WHERE scope_type='LOCATION' AND scope_id=${scopeId} AND domain=${domain}` as unknown[])[0],
} });
const actions: typeof import("@/app/(main)/settings/conversations/device-actions") = require("@/app/(main)/settings/conversations/device-actions");
const devices: typeof import("@/lib/studio/devices") = require("@/lib/studio/devices");

async function journey(edition: "estio" | "substo") {
  app = edition;
  locationId = "fixture-" + app;
  deviceId = randomUUID();
  const token = "studio_device_" + (app === "estio" ? "a" : "b").repeat(43);
  const role = app === "estio" ? "agency" : "creator";
  const sample = stockReplyCase(app, role);
  const rules = { ...defaultReplyRules, setup: { role, profileVersion: 0 } };
  await db.$executeRaw`SELECT public.test_location(${locationId},${app})`;
  await db.$executeRaw`SELECT public.test_member(${locationId},${owner},'admin')`;
  await db.$executeRaw`INSERT INTO public.access_request(realm,email,subject,state) VALUES(${app},'owner@test.invalid',${owner},'active')`;
  await db.$executeRaw`INSERT INTO public.settings_documents(scope_id,scope_type,domain,version,payload)
    VALUES(${locationId},'LOCATION','location.replies',1,${JSON.stringify(rules)}::jsonb)`;
  await db.$executeRaw`INSERT INTO studio.studio_devices(id,location_id,app,token_hash,name,request_id,created_by,seen_at,report,
    processing_enabled,desired_config,config_version,applied_config_version,config_status)
    VALUES(${deviceId}::uuid,${locationId},${app},${devices.hashStudioDeviceToken(token)},'Fixture Mac',gen_random_uuid(),${owner},now(),
    '{"handlers":["studio.text_run","studio.reply_setup"],"replySetupVersion":1,"textRouteVersion":1,"nativeSubscriptionVersion":1,
    "codex":{"installed":true,"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"capacity":{"codex":true}}',
    true,'{"features":{"text":true},"textProvider":"codex"}',1,1,'applied')`;

  // An owner-selected task model must come from this app's current device report.
  const selectedModel = native ? null : "fictional-" + app;
  if (selectedModel) {
    const aiRouting = {version: 1, chain: [{kind: "device_codex", model: null}], taskDefaults: {text: {device_codex: selectedModel}}};
    await db.$executeRaw`INSERT INTO public.settings_documents(scope_id,scope_type,domain,version,payload)
      VALUES(${locationId},'LOCATION','location.ai',1,${JSON.stringify({aiRouting})}::jsonb)`;
    assert.equal(await actions.getReplyDeviceOffer(locationId), null, "no model report");
    const report = async (models: string[], at = new Date()) => {
      const fields = JSON.stringify({ models, modelsCheckedAt: at.toISOString() });
      await db.$executeRaw`UPDATE studio.studio_devices SET report=jsonb_set(report,'{codex}',(report->'codex') || ${fields}::jsonb)
        WHERE id=${deviceId}::uuid`;
    };
    await report([selectedModel],new Date(0));
    assert.equal(await actions.getReplyDeviceOffer(locationId),null,"expired report");
    await report([selectedModel]);
    const current = await actions.getReplyDeviceOffer(locationId);
    const { getAiConnections } = require("@/lib/ai/connections") as typeof import("@/lib/ai/connections");
    const { toClientConnection } = await import("@/lib/ai/connections-model");
    const { summarizeKinds } = await import("@/components/ai-settings/settings-model");
    const connections = (await getAiConnections(locationId)).connections ?? [];
    const modelIds = (viewer: string) => summarizeKinds(connections.map(c => toClientConnection(c, viewer)))
      .device_codex.models.map(m => m.id);
    assert.deepEqual(modelIds(owner), [selectedModel]);
    assert.deepEqual(modelIds("another-member"), []);
    assert.ok(current && current.provider.includes(selectedModel), "review the chosen model");
    await report(["a-different-model"]);
    await assert.rejects(devices.executeStudioDeviceManagement(locationId, {
      action: "save_config", deviceId, expectedVersion: 1,
      config: { ...defaultDeviceConfig, textProvider: "codex", textModel: selectedModel },
    }), /model/i, "a stale Computer form cannot reselect a withdrawn model");
    assert.equal(await actions.getReplyDeviceOffer(locationId), null, "retired model");
    const rejected = await actions.startReplyDeviceRequest(locationId, { operation: "style", requestId: randomUUID(), token: current.token, consent: true });
    assert.equal(rejected.status, "failed");
    await report([selectedModel]);
  }
  const workerId = "mac:fixture";
  const commands: string[] = [];
  const queue = createDeviceStudioQueue({ origin: "https://example.test", token }, {
    replySetupVersion: 1, textReady: () => true,
    fetcher: async (url, init) => {
      const op = String(url).split("/").at(-1)! as "claim_scheduled" | "extend" | "complete" | "fail";
      const body = readDeviceCommand(op, JSON.parse(String(init?.body)));
      assert.equal(body.replySetupVersion, 1);
      const data = await devices.executeStudioDeviceCommand(token, app, op, body,
        async (loc, actor) => loc === locationId && actor === owner);
      commands.push(op);
      return Response.json({ ok: true, data });
    },
  });
  let savedStyle: string | undefined;
  // Only the simulated CLI loses a model between approval and the local preflight.
  const cases = native ? ["style", "rehearsal"] as const : ["withdrawn", "style", "rehearsal"] as const;
  for (const scenario of cases) {
    const operation = scenario === "withdrawn" ? "style" : scenario;
    const offer = await actions.getReplyDeviceOffer(locationId);
    assert.ok(offer, app + " " + operation + " missing offer");
    assert.equal(offer.sample, sample.sample);
    assert.deepEqual(offer.profile, savedStyle ? { ...profile(), savedStyle } : profile());
    assert.equal(offer.rulesVersion, savedStyle ? 2 : 1);
    const requestId = randomUUID();
    const start = await actions.startReplyDeviceRequest(locationId, { operation, requestId, token: offer.token, consent: true });
    assert.equal(start.status, "queued");
    const [job] = await queue.claim(workerId, 1, 120, "normal");
    assert.equal(job.payload.requestId, requestId);
    assert.equal(job.payload.provider, "codex");
    assert.equal(job.payload.model, selectedModel);
    let generations = 0;
    const adapter = createLocalTextAdapter("codex", async request => {
      assert.equal(request.command, "codex");
      if (!request.subscriptionGeneration) {
        if (selectedModel && request.args[0] === "app-server") {
          return {stderr: "", stdout: JSON.stringify({id: 2, result: {data: [{id: scenario === "withdrawn" ? "replacement" : selectedModel, hidden: false}]}})};
        }
        const probe = request.args.join(" ");
        assert.ok(["--version", "exec --help", "login status"].includes(probe));
        if (native) return runNativeProcess(request);
        return { stderr: "", stdout: probe === "--version" ? "1.2.3" : probe === "login status"
          ? "Logged in using ChatGPT" : "--ignore-user-config --ignore-rules --ephemeral --output-schema --json" };
      }
      assert.equal(++generations, 1);
      if (selectedModel) assert.equal(request.args[request.args.indexOf("--model") + 1], selectedModel);
      assert.deepEqual(commands, ["claim_scheduled", "extend"]);
      assert.ok(request.args.includes('forced_login_method="chatgpt"') && request.args.includes('web_search="disabled"'));
      assert.ok(request.input?.includes("reply_device_" + operation));
      assert.ok(request.input?.includes(sample.sample) && request.input.includes(profile().business));
      if (savedStyle) assert.ok(request.input?.includes(JSON.stringify(savedStyle)));
      assert.doesNotMatch(request.input!, /fixture-owner|private@example|fixture-estio|fixture-substo/);
      if (native) return runNativeProcess(request);
      const output = { example: app === "estio" ? "Which property would you like to view on Friday?" : "What deliverables do you have in mind?", ...(savedStyle ? {} : { style: "Keep it short for " + profile().audience }) };
      return { stderr: "", stdout: [
        { type: "item.completed", item: { type: "agent_message", text: JSON.stringify(output) } }, { type: "turn.completed" },
      ].map(event => JSON.stringify(event)).join("\n") };
    });
    const handler = createReplySetupHandler({
      deviceId, queue, enabled: () => true, configVersion: () => 1,
      adapter: provider => { assert.equal(provider, "codex"); return adapter; },
      usage: async () => native ? readNativeUsage() : {},
    });
    const context = { workerId, signal: AbortSignal.timeout(105000) };
    if (scenario === "withdrawn") {
      let failureCode = "";
      await assert.rejects(handler(job, context), (error: {code: string}) => {
        failureCode = error.code;
        return Boolean(failureCode);
      });
      assert.equal(generations, 0);
      assert.equal(failureCode, "reply_unavailable");
      assert.equal(await queue.fail(job.id, workerId, {code: failureCode, message: "Unavailable", retryable: false}, job.lease_token), "failed");
      assert.deepEqual(commands.splice(0), ["claim_scheduled", "fail"]);
      const receipt = await actions.readReplyDeviceRequest(locationId, requestId);
      assert.equal(receipt.status, "failed", "a missing model before generation has a known result");
      assert.match(receipt.error ?? "", /model/i);
      continue;
    }
    const result = replyCompletion.parse(await handler(job, context));
    assert.equal(generations, 1);
    assert.equal(result.executionUsage.provider, "codex");
    assert.equal(result.executionUsage.funding, "subscription");
    assert.equal(await queue.complete(job.id, workerId, result, job.lease_token), true);
    assert.deepEqual(commands.splice(0), ["claim_scheduled", "extend", "complete"]);
    const receipt = await actions.readReplyDeviceRequest(locationId, requestId);
    assert.equal(receipt.status, "completed");
    if (selectedModel) assert.equal(receipt.model, "Codex · " + selectedModel);
    assert.equal(receipt.example, result.output.example);
    if (operation === "style") {
      assert.ok("style" in result.output && receipt.style === result.output.style);
      assert.equal((await actions.getReplyDeviceOffer(locationId))?.profile.savedStyle, undefined);
      savedStyle = receipt.style;
      assert.equal(await db.$executeRaw`UPDATE public.settings_documents SET version=2,
        payload=${JSON.stringify({ ...rules, style: savedStyle })}::jsonb
        WHERE scope_id=${locationId} AND domain='location.replies' AND version=1`, 1);
      await db.$disconnect(); // Reopen the saved proposal on a fresh connection for rehearsal.
    }
    console.log(JSON.stringify({ app, operation, native, model: receipt.model, sample: sample.sample, output: result.output }));
  }
  if (selectedModel) {
    const save = (expectedVersion: number, textModel: string | null) =>
      devices.executeStudioDeviceManagement(locationId, {
        action: "save_config", deviceId, expectedVersion,
        config: { ...defaultDeviceConfig, languages: expectedVersion === 1 ? ["en"] : ["en", "el"], textProvider: "codex", textModel },
      });
    assert.equal((await save(1, selectedModel)).version, 2);
    await db.$executeRaw`UPDATE studio.studio_devices SET report=report-'codex' WHERE id=${deviceId}::uuid`;
    assert.equal((await save(2, selectedModel)).version, 3, "an existing preference survives unrelated edits");
    assert.equal((await save(3, null)).version, 4, "the owner can clear a retired preference");
    await assert.rejects(save(4, selectedModel), /model/i);
  }
}

async function main() {
  await db.$executeRaw`CREATE TABLE public."AiSkillPolicy" ("locationId" text,"skillId" text,enabled boolean)`;
  process.env.STUDIO_REPLY_DEVICE_OPERATIONS = "style,rehearsal";
  process.env.STUDIO_REPLY_SETUP_ADAPTERS = "estio/codex,substo/codex";
  await journey("estio");
  await journey("substo");
}
main().catch(error => {
  console.error(native ? "Native setup check stopped. Verify the subscription before retrying." : error);
  process.exitCode = 1;
}).finally(() => db.$disconnect());
