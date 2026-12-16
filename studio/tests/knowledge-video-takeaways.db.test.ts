import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test, { after, mock } from "node:test";
import { PrismaClient } from "@prisma/client";
import { StudioCommandError } from "../../lib/studio/command-error";
import { studioCommandResponse } from "../../lib/studio/command-http";
import { createStudioDb, StudioDbError, type StudioDb } from "../../lib/studio/db";
import { PAIRING_CODE_ALPHABET } from "../../lib/studio/devices-policy";
import type { KnowledgeOutline } from "../../lib/studio/knowledge-outline";
import { createSubscriptionTextRunHandler } from "../../lib/studio/companion/text-run";
import { defaultDeviceConfig, readDeviceCommand } from "../../lib/studio/devices-policy";
import type { StudioJob } from "../../lib/studio/worker/queue";
import { studioTextConsent } from "../../lib/studio/text-provider";
import type { VideoSynthesis } from "../../lib/studio/video-synthesis";

const url = new URL(process.env.STUDIO_TEST_DATABASE_URL ?? "postgresql://invalid");
const socket = url.searchParams.get("host");
if (url.hostname !== "localhost" || !socket || !/\/(estio-studio-test|estio-video-takeaways)\.[^/]+(?:\/socket)?$/.test(socket)) {
  throw new Error("Run against the disposable Studio test database.");
}

const client = new PrismaClient({ datasources: { db: { url: url.href } } });
const db = createStudioDb(client);
const locationId = `video-takeaways-${randomUUID()}`;
const owner = "video-test-owner";
const teammate = "video-test-member";
const app = "substo";
const origin = "https://substo.example";
const token = randomBytes(32).toString("hex");
const pairingCode = Array.from(randomBytes(8), byte => PAIRING_CODE_ALPHABET[byte % PAIRING_CODE_ALPHABET.length]).join("");
const requireFromTest = createRequire(import.meta.url);
let actor = owner;
let authorize = true;
let macReady = true;
let loseReply = false;
let interruptEnqueue = false;
let enqueueCalls = 0;
let pairedDevice: string;
after(() => client.$disconnect());

mock.module("server-only", { namedExports: {} });
mock.module(requireFromTest.resolve("@clerk/nextjs/server"), { namedExports: { auth: async () => ({ actor: null }) } });
mock.module(new URL("../../lib/studio/access.ts", import.meta.url).href, { namedExports: {
  getStudioAccess: async () => ({ locationId, app, userId: actor }),
} });
mock.module(new URL("../../lib/studio/paid-workspace.ts", import.meta.url).href, { namedExports: {
  requireOwnStudioCommandLocation: async () => {
    if (!authorize) throw new StudioCommandError("Sign in as the authorized account.", 403);
    return { locationId, app, userId: actor };
  },
} });
mock.module(new URL("../../lib/studio/text-route.ts", import.meta.url).href, { namedExports: {
  resolveStudioTextCommand: async (_access: unknown, _workflow: unknown, command: Record<string, unknown>) => {
    if (!macReady) throw new StudioCommandError("fixture_internal_route_detail", 409);
    return { ...command, provider: "location_order", confirmRoute: true, confirmSubscription: true,
      route: { candidates: [{ kind: "device_codex", model: null, deviceId: pairedDevice }] } };
  },
} });
for (const [file, names] of [["knowledge-triage", ["clearAgentTriage", "confirmAgentTriage", "runAgentTriage"]],
  ["knowledge-curator", ["enqueueKnowledgeIntake"]]] as const) {
  mock.module(new URL(`../../lib/studio/${file}.ts`, import.meta.url).href, {
    namedExports: Object.fromEntries(names.map(name => [name, () => assert.fail("Unrelated workflow called")])),
  });
}
const call: StudioDb["call"] = async <T>(fn: string, args?: Record<string, unknown>) => {
  if (fn === "studio_enqueue_knowledge_outline") {
    enqueueCalls++;
    if (interruptEnqueue) throw new StudioDbError(503);
  }
  const result = await db.call<T>(fn, args);
  if (fn === "studio_enqueue_knowledge_outline" && loseReply) throw new StudioDbError(503);
  if (fn === "studio_get_knowledge_outline" && result) {
    // Older outline readers include review IDs, but omit job IDs.
    for (const batch of (result as unknown as KnowledgeOutline).batches) delete batch.jobId;
  }
  return result;
};
mock.module(new URL("../../lib/studio/studio-db.ts", import.meta.url).href, { namedExports: { studioDb: { ...db, call } } });

test("video takeaway API reuses the enrolled outline and exposes only the owner's current queue reason", async () => {
  const { getKnowledgeOutline, executeKnowledgeExtraction, readStudioKnowledgeCommand } = await import("../../lib/studio/knowledge-extraction");
  const source = randomUUID();
  await client.$executeRaw`select studio.studio_create_substo_location(${locationId},'Video takeaway tests',${owner})`;
  await client.$executeRaw`select public.test_member(${locationId},${teammate},'member')`;
  const [{ id }] = await client.$queryRaw<{ id: string }[]>`
    select public.test_knowledge_agent_pair(${locationId},${owner},${pairingCode},${token})::text as id`;
  pairedDevice = id;
  await client.$executeRaw`update studio.studio_devices set report=report||'{"knowledgeResourceVersion":1,"knowledgeBackgroundWait":"memory_pressure",
    "knowledgeOutlineVersion":2,"knowledgeEvidenceVersion":2,"knowledgeCurationVersion":1,"textRouteVersion":1}'::jsonb where id=${id}::uuid`;
  const transcript = "The speaker explains how frost alerts help protect the orchard.";
  await client.$executeRaw`select studio.studio_save_record(${locationId},${source}::uuid,'reference',
    'Frost talk',jsonb_build_object('format','video','transcript',${transcript}::text,'notes','Other evidence'),0,${owner})`;

  const initial = { action: "enqueueOutline", requestId: randomUUID(), sourceId: source, expectedVersion: 1,
    mode: "record_text", inputId: "transcript", provider: "subscription", confirmSubscription: true };
  const post = async (patch: Partial<typeof initial> = {}) => {
    const response = await studioCommandResponse(new Request(`${origin}/studio/knowledge/extractions/api`, {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ ...initial, ...patch }),
    }), { profile: async () => ({ origin }), parse: readStudioKnowledgeCommand,
      execute: command => executeKnowledgeExtraction(locationId, command) });
    return { status: response.status, payload: await response.json() };
  };

  macReady = false;
  const unavailable = await post();
  assert.equal(unavailable.status, 409);
  assert.match(unavailable.payload.error, /paired Mac is not ready/);
  assert.equal(enqueueCalls, 0);
  authorize = false;
  assert.equal((await post()).status, 403);
  authorize = true;
  macReady = true;
  interruptEnqueue = true;
  assert.deepEqual(await post(), { status: 503,
    payload: { error: "The command could not be confirmed. Retry the same command to check its outcome." } });
  interruptEnqueue = false;
  loseReply = true;
  const recovered = await post();
  assert.equal(recovered.status, 200);
  const outlineId: string = recovered.payload.outlineId;
  assert.ok(outlineId);
  assert.equal(enqueueCalls, 2, "each POST attempts at most one enqueue");
  loseReply = false;

  await client.$executeRaw`update studio.studio_jobs set last_error_message='fixture_private_diagnostic' where location_id=${locationId}`;
  const queued = await getKnowledgeOutline(locationId, outlineId);
  assert.equal(queued?.provider, "location_order");
  assert.equal(queued?.usesMac, true);
  assert.equal(queued?.waitReason, "memory_pressure");
  assert.equal(queued?.batches[0].status, "queued");
  assert.equal(queued?.batches[0].snapshot.units[0].text, transcript);
  assert.equal(queued?.batches[0].error, null);
  const duplicate = await post({ requestId: randomUUID() });
  assert.deepEqual(duplicate, recovered);
  assert.equal((await post({ requestId: randomUUID(), inputId: "notes" })).status, 409);
  assert.equal((await post({ inputId: "notes" })).status, 409);

  actor = teammate;
  assert.equal((await getKnowledgeOutline(locationId, outlineId))?.waitReason, undefined);
  assert.equal((await getKnowledgeOutline(locationId, outlineId))?.usesMac, undefined);
  assert.equal((await post({ requestId: randomUUID() })).status, 409);
  actor = owner;
  macReady = false;
  assert.deepEqual(await post(), recovered);
  assert.deepEqual(await post({ requestId: randomUUID() }), recovered);

  await client.$executeRaw`update studio.studio_devices set seen_at=statement_timestamp()-interval '2 minutes' where id=${id}::uuid`;
  assert.equal((await getKnowledgeOutline(locationId, outlineId))?.waitReason, "offline");
  await client.$executeRaw`update studio.studio_devices set seen_at=statement_timestamp(), paused=true where id=${id}::uuid`;
  assert.equal((await getKnowledgeOutline(locationId, outlineId))?.waitReason, "paused");
  await client.$executeRaw`update studio.studio_devices set paused=false,
    report=(report-'knowledgeBackgroundWait')||'{"capacity":{"codex":false}}' where id=${id}::uuid`;
  assert.equal((await getKnowledgeOutline(locationId, outlineId))?.waitReason, "capacity");
  for (const reason of ["cpu_pressure", "resource_check"]) {
    await client.$executeRaw`update studio.studio_devices set
      report=report||jsonb_build_object('knowledgeBackgroundWait',${reason}::text) where id=${id}::uuid`;
    assert.equal((await getKnowledgeOutline(locationId, outlineId))?.waitReason, reason);
  }
  await client.$executeRaw`update studio.studio_devices set report=report||'{"capacity":{"codex":true},"knowledgeBackgroundWait":"fixture_private_diagnostic"}' where id=${id}::uuid`;
  assert.equal((await getKnowledgeOutline(locationId, outlineId))?.waitReason, undefined);

  const claim = await db.call<{ jobs: Array<{ id: string; lease_token: string }> }>("studio_claim_scheduled_device", {
    p_token_hash: token, p_app: app, p_body: { workerId: "takeaways", limit: 1, leaseSeconds: 30, resourceMode: "normal", textReady: true },
    p_estio_authorized_by: null, p_observed: null,
  });
  assert.equal(claim.jobs.length, 1);
  const running = await getKnowledgeOutline(locationId, outlineId);
  assert.equal(running?.batches[0].status, "running");
  assert.equal(running?.usesMac, true);
  assert.equal(running?.waitReason, undefined);
  const [job] = claim.jobs;
  assert.equal(await db.call("studio_priority_device_command", {
    p_token_hash: token, p_app: app, p_operation: "complete", p_estio_authorized_by: null, p_observed: null,
    p_body: { workerId: "takeaways", jobId: job.id, leaseToken: job.lease_token,
      result: { output: { findings: [] }, provider: "codex", model: "native-default" } },
  }), true);
  const done = await getKnowledgeOutline(locationId, outlineId);
  assert.equal(done?.usesMac, true);
  assert.equal(done?.batches[0].status, "succeeded");
  assert.deepEqual(await post(), recovered);
  assert.equal((await post({ requestId: randomUUID() })).status, 409);
  const [{ count }] = await client.$queryRaw<{ count: number }[]>`select count(*)::int from studio.studio_jobs where location_id=${locationId}`;
  assert.equal(count, 1);
});

test("the legacy video command dispatches on the real device path and reloads a validated result", async () => {
  const { getKnowledgeOutline, executeKnowledgeExtraction, readStudioKnowledgeCommand } = await import("../../lib/studio/knowledge-extraction");
  const source = randomUUID();
  actor = owner;
  macReady = true;
  await client.$executeRaw`update studio.studio_devices set report=report||'{"deviceAiRouteVersion":1,"videoSynthesisVersion":1,
    "claude":{"ready":true,"authenticated":true,"loginMethod":"claudeai"},"capacity":{"codex":true,"claude":true}}'::jsonb
    where id=${pairedDevice}::uuid`;
  const transcript = "Check how damp the soil is after the rain before restarting the watering schedule.";
  await client.$executeRaw`select studio.studio_save_record(${locationId},${source}::uuid,'reference',
    'Garden demonstration',jsonb_build_object('format','video','transcript',${transcript}::text),0,${owner})`;

  const post = async (command: Record<string, unknown>) => {
    const response = await studioCommandResponse(new Request(`${origin}/studio/knowledge/extractions/api`, {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(command),
    }), { profile: async () => ({ origin }), parse: readStudioKnowledgeCommand,
      execute: parsed => executeKnowledgeExtraction(locationId, parsed) });
    return { status: response.status, payload: await response.json() };
  };
  const started = await post({ action: "enqueueOutline", requestId: randomUUID(), sourceId: source, expectedVersion: 1,
    mode: "record_text", inputId: "transcript", ...studioTextConsent("subscription", true) });
  assert.equal(started.status, 200);
  const outlineId: string = started.payload.outlineId;
  const claim = async () => (await db.call<{ jobs: StudioJob[] }>("studio_claim_scheduled_device", {
    p_token_hash: token, p_app: app,
    p_body: readDeviceCommand("claim_scheduled", { workerId: "video-synthesis", limit: 1, leaseSeconds: 30, resourceMode: "normal", textReady: true }),
    p_estio_authorized_by: null, p_observed: null,
  })).jobs;
  const complete = (job: StudioJob, result: Record<string, unknown>) => db.call("studio_priority_device_command", {
    p_token_hash: token, p_app: app, p_estio_authorized_by: null, p_observed: null, p_operation: "complete",
    p_body: readDeviceCommand("complete", { workerId: "video-synthesis", jobId: job.id, leaseToken: job.lease_token, result }),
  });

  const [reading] = await claim();
  const snapshot = reading.payload.snapshot as { units: { id: string }[] };
  assert.equal(await complete(reading, { provider: "codex", model: "native-default", output: { findings: [{
    kind: "claim", unitId: snapshot.units[0].id, evidenceRole: "proof", quote: transcript,
    statement: transcript, suggestedTopic: "Watering", topicPath: ["Watering"],
    curation: { featured: true, use: "Watering after rain", equivalentPoint: null, basis: "advice" },
  }] } }), true);
  const read = await getKnowledgeOutline(locationId, outlineId);
  assert.equal(read?.synthesis, undefined);
  assert.equal((await claim()).length, 0, "visiting a completed legacy read started no job");
  const command = { action: "synthesizeVideo", outlineId, requestId: randomUUID(), ...studioTextConsent("subscription", true) };
  assert.equal((await post({ ...command, confirmSubscription: false, confirmPaid: true })).status, 400);
  actor = teammate;
  assert.equal((await post(command)).status, 403);
  actor = owner;
  const queued = await post(command);
  assert.equal(queued.status, 200);
  assert.deepEqual(await post(command), queued);
  assert.equal((await getKnowledgeOutline(locationId, outlineId))?.synthesis?.status, "queued");

  const [first] = await claim();
  assert.equal(first.id, queued.payload.jobId);
  assert.equal(first.payload.workflow, "video_synthesis");
  assert.equal(first.payload.provider, "codex");
  assert.equal(await db.call("studio_priority_device_command", {
    p_token_hash: token, p_app: app, p_estio_authorized_by: null, p_observed: null, p_operation: "fail",
    p_body: readDeviceCommand("fail", { workerId: "video-synthesis", jobId: first.id, leaseToken: first.lease_token,
      failure: { code: "subscription_capacity", message: "Fixture capacity pause.", retryable: true, retryAfterSeconds: 300 } }),
  }), "retry_scheduled");
  const [job] = await claim();
  assert.equal(job.id, first.id);
  assert.equal(job.payload.provider, "claude");
  const key = `finding:${read?.batches[0].reviewId}:0`;
  const result: VideoSynthesis = {
    overview: { title: "Check moisture before watering", text: "The gardener checks the soil to decide when watering should resume after rain.", refs: [key] },
    concepts: [{ title: "Check the soil", text: "Test whether the soil is still damp.", kind: "method", refs: [key], details: [], steps: [] }],
    ideas: [{ title: "Test a different soil", angle: "Compare soil types after equal rain.", hook: "Which soil stays damp?",
      payoff: "Show how to set up a moisture check.", refs: [key] }],
  };
  let calls = 0;
  const run = createSubscriptionTextRunHandler({
    adapter: provider => ({
      provider, readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "claudeai", models: [] }),
      generate: async request => {
        calls++;
        assert.match(request.prompt, /Check how damp the soil is after the rain/);
        return request.validate(result);
      },
    }),
    usage: async () => ({ claudeAgent: { remaining: 90, windows: [], at: new Date().toISOString() } }),
    enabled: () => true, config: () => ({ ...defaultDeviceConfig, features: { ...defaultDeviceConfig.features, text: true } }),
    configVersion: () => Number(job.payload.configVersion),
  });
  const reply = await run(job, { workerId: "video-synthesis", signal: new AbortController().signal });
  assert.equal(await complete(job, reply), true);
  assert.equal(await complete(job, reply), false);
  assert.deepEqual((await getKnowledgeOutline(locationId, outlineId))?.synthesis, { status: "ready", completed: 1, total: 1, rememberReadId: job.id, result });
  assert.deepEqual((await getKnowledgeOutline(locationId, outlineId))?.synthesis?.result, result);
  assert.equal((await claim()).length, 0);
  assert.equal(calls, 1);
});
