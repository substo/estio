import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb, StudioDbError } from "../../lib/studio/db";
import { readDeviceCommand, type DeviceOperation } from "../../lib/studio/devices-policy";
import { createKnowledgeWatchHandler } from "../../lib/studio/knowledge-watches-collector";
import { StudioJobError } from "../../lib/studio/worker/handlers";
import { createDbStudioQueue, type StudioJob } from "../../lib/studio/worker/queue";

test("Companion 84 collects scheduled conversations through the Knowledge agent", async () => {
  const url = process.env.STUDIO_TEST_DATABASE_URL;
  assert.ok(url);
  const client = new PrismaClient({ datasourceUrl: url });
  const db = createStudioDb(client);
  const queue = createDbStudioQueue(db);
  const loc = "scheduled-conversation-84";
  const actor = "scheduled-conversation-owner";
  const app = "substo";
  const repoPath = "/fixture/orchard";
  const tokenHash = randomBytes(32).toString("hex");
  const report = {
    version: "studio-companion-84", platform: "darwin", arch: "arm64",
    knowledgeRepositoryVersion: 1, knowledgeRepositoryReady: true, knowledgeConversationsVersion: 1,
    knowledgeConversationLearningVersion: 1, knowledgeAgentVersion: 1, knowledgeAgentConversationVersion: 1,
    knowledgeAgentBudgetVersion: 1, knowledgeProjectAccessVersion: 1, knowledgeConversationBackfillVersion: 1, knowledgeT3Version: 1,
    knowledgeAgentProviders: ["codex"], deviceAiRouteVersion: 1,
    knowledgeConversationCheckouts: [repoPath], handlers: ["studio.text_run", "studio.knowledge_agent", "studio.knowledge_repository"],
    capacity: { codex: true }, codex: { ready: true, authenticated: true, loginMethod: "chatgpt" },
  };
  const workerId = "fixture-mac";
  const hostId = "fixture-host";
  const command = <T>(operation: DeviceOperation, body: Record<string, unknown>) => db.call<T>("studio_priority_device_command", {
    p_token_hash: tokenHash, p_app: app, p_operation: operation,
    p_body: readDeviceCommand(operation, { workerId, ...body }),
  });
  const heartbeat = (fields: Record<string, unknown>) => command("heartbeat", {
    release: report.version, startedAt: new Date().toISOString(), report: fields,
  });
  type DeviceJob = StudioJob & { route: { candidates: { kind: string; deviceId: string }[] } };
  const claim = async () => (await db.call<{ jobs: DeviceJob[] }>(
    "studio_claim_scheduled_device", {
      p_token_hash: tokenHash, p_app: app, p_estio_authorized_by: null, p_observed: null,
      p_body: readDeviceCommand("claim_scheduled", {
        workerId, leaseSeconds: 90, limit: 1, resourceMode: "normal", knowledgeRepositoryReady: true, knowledgeAgentReady: true, knowledgeProjectAccessVersion: 1,
      }),
    })).jobs;
  const handler = createKnowledgeWatchHandler(db, { web: () => assert.fail("Unexpected web request") });
  const run = (job: StudioJob) => handler(job, { workerId: hostId, signal: new AbortController().signal });
  const waiting = (error: unknown) => error instanceof StudioJobError && error.code === "knowledge_watch_wait";
  const conversation = "a".repeat(32);
  const positions = { [conversation]: 42 };
  const result = {
    turns: [
      { agent: "t3_code", conversation, role: "user", timestamp: "2026-12-15T07:00:00Z", text: "Keep alerts on the device." },
      { agent: "t3_code", conversation, role: "assistant", timestamp: "2026-12-15T07:01:00Z", text: "Alerts stay on the device." },
    ],
    positions, more: false, redactions: 1, t3: "readable",
  };

  try {
    await client.$executeRaw`SELECT studio.studio_create_substo_location(${loc},'Orchard fixture',${actor})`;
    const [{ device }] = await client.$queryRaw<{ device: string }[]>`
      SELECT public.test_knowledge_agent_pair(${loc},${actor},'KBWRAXYZ',${tokenHash}) AS device`;
    const { topicId: subject } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
      p_location: loc, p_app: app, p_user: actor, p_request: randomUUID(), p_name: "Orchard fixture",
      p_template: "product", p_lenses: ["feature"],
    });
    await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${loc})`;
    await heartbeat({ ...report, unknownFixtureField: "discard me" });
    const [{ storedReport }] = await client.$queryRaw<{ storedReport: typeof report }[]>`
      SELECT report AS "storedReport" FROM studio.studio_devices WHERE id=${device}::uuid`;
    assert.ok(!Object.hasOwn(storedReport, "unknownFixtureField"));
    assert.ok(!Object.hasOwn(storedReport, "knowledgeLocalProjectVersion"));
    const { id: watch } = await db.call<{ id: string }>("studio_knowledge_watch_command", {
      p_location: loc, p_app: app, p_user: actor, p_request: randomUUID(), p_action: "create",
      p_input: { sourceType: "agent_conversations", subjectId: subject, authority: "internal", cadenceHours: 24,
        target: { repoPath, agents: ["t3_code"], backfillDays: "all" } },
    });
    const scheduledCheck = async () => {
      const [{ id }] = await client.$queryRaw<{ id: string }[]>`
        SELECT studio.studio_queue_knowledge_watch(w) AS id FROM studio.studio_knowledge_watches w WHERE id=${watch}::uuid`;
      const [job] = await client.$queryRaw<StudioJob[]>`
        UPDATE studio.studio_jobs SET status='running', attempts=1, lease_owner=${hostId}, lease_token=${randomUUID()}::uuid,
          lease_expires_at=clock_timestamp()+interval '10 minutes'
        WHERE id=${id}::uuid RETURNING id, location_id, kind, payload, lease_token, attempts, max_attempts`;
      return job;
    };
    const collectionRows = () => client.$queryRaw<{ id: string; payload: Record<string, unknown> }[]>`
      SELECT id,payload FROM studio.studio_jobs WHERE location_id=${loc} AND kind='studio.knowledge_repository' ORDER BY created_at`;
    const agentRows = () => client.$queryRaw<{ id: string; status: string }[]>`
      SELECT id,status FROM studio.studio_jobs WHERE location_id=${loc} AND kind='studio.knowledge_agent'`;
    const watchState = async () => (await client.$queryRaw<{
      state: { items?: Record<string, string>; frontier?: unknown[]; failures: number; cursor?: string };
      last_error: string | null; last_fingerprint: string | null; backoff: boolean;
    }[]>`
      SELECT target->'_watch' AS state,last_error,last_fingerprint,next_run_at>clock_timestamp() AS backoff
      FROM studio.studio_knowledge_watches WHERE id=${watch}::uuid`)[0];

    // Missing approval should propagate the typed Mac error, schedule a retry and leave the cursor alone.
    const early = await scheduledCheck();
    const collect = (job: StudioJob) => db.call("studio_knowledge_watch_companion_job", {
      p_location: loc, p_watch: watch, p_token: job.payload.token, p_worker_lease: job.lease_token, p_record: null, p_url: null,
    });
    await heartbeat({ ...report, knowledgeConversationCheckouts: ["/fixture/other"] });
    await assert.rejects(() => collect(early), (error: unknown) => error instanceof StudioDbError && error.code === "KW004");
    await assert.rejects(() => run(early), error => {
      assert.ok(error instanceof StudioJobError);
      assert.equal(error.code, "knowledge_watch_mac_unavailable");
      assert.match(error.message, /A ready paired Mac is required/);
      return true;
    });
    assert.equal(await queue.fail(early.id, hostId, { code: "knowledge_watch_mac_unavailable", message: "Mac unavailable", retryable: false }, early.lease_token), "failed");
    assert.equal((await watchState()).state.frontier, undefined);
    assert.equal((await watchState()).state.failures, 1);
    assert.equal((await watchState()).last_error, "A ready paired Mac is required to collect this source.");
    assert.equal((await watchState()).backoff, true);
    assert.deepEqual(await collectionRows(), []);

    await heartbeat(report);
    const job = await scheduledCheck();
    await assert.rejects(() => run(job), waiting);
    const [collection] = await collectionRows();
    assert.equal(collection.payload.conversationAgent, true);
    assert.equal(collection.payload.repoPath, repoPath);
    await heartbeat({ ...report, knowledgeAgentConversationVersion: undefined });
    assert.deepEqual(await claim(), []);
    await heartbeat(report);
    const [leased] = await claim();
    assert.equal(leased.id, collection.id);
    const collectionLease = { jobId: leased.id, leaseToken: leased.lease_token };
    await heartbeat({ ...report, knowledgeConversationCheckouts: [] });
    assert.equal(await command("extend", { ...collectionLease, leaseSeconds: 90 }), false);
    assert.equal(await command("complete", { ...collectionLease, result }), false);
    await heartbeat(report);
    assert.equal(await command("complete", { ...collectionLease, result }), true);
    await heartbeat({ ...report, codex: { ready: false, authenticated: true, loginMethod: "chatgpt" } });
    await assert.rejects(() => run(job), waiting);
    assert.deepEqual(await agentRows(), []);
    await heartbeat(report);
    await assert.rejects(() => run(job), waiting);
    assert.equal((await watchState()).state.frontier, undefined);
    assert.deepEqual((await watchState()).state.items ?? {}, {});

    const [agent] = await claim();
    assert.ok(agent, "Expected a Knowledge agent lease");
    assert.equal(agent.kind, "studio.knowledge_agent");
    assert.equal(agent.payload.sourceKind, "watch");
    assert.equal(agent.payload.collectionId, collection.id);
    assert.deepEqual(agent.route.candidates.map(({ kind, deviceId }) => ({ kind, deviceId })), [{ kind: "device_codex", deviceId: device }]);
    const budget = agent.payload.runBudget as { unitTokens: number; unitMs: number; paidMicros: number };
    assert.ok(budget.unitTokens > 0 && budget.unitTokens <= 96_000);
    assert.ok(budget.unitMs > 0 && budget.unitMs <= 300_000);
    assert.equal(budget.paidMicros, 0);
    const agentLease = { jobId: agent.id, leaseToken: agent.lease_token, capability: agent.payload.capability };
    const thread = await command<{ parts: Array<{ partId: string; text: string }>; readHead: unknown }>(
      "knowledge_agent_tool", { ...agentLease, tool: "read_thread", input: {} });
    assert.deepEqual(thread.readHead, { [conversation]: { from: null, through: 42 } });
    assert.ok(thread.parts.some(part => part.text.includes("Alerts stay on the device.")));
    await command("knowledge_agent_tool", { ...agentLease, tool: "complete_intake",
      input: { processedPartIds: thread.parts.map(part => part.partId), proposalIds: [], skipReason: "Fixture comparison." } });
    assert.equal(await command("complete", { ...agentLease, result: {
      capability: agentLease.capability, knowledgeAgent: true, provider: "codex", model: "native-default",
      usage: { input: 0, cached: 0, output: 0 }, wallMs: 0,
    } }), true);
    assert.deepEqual(await run(job), { accepted: true, changed: true });
    assert.equal(await queue.complete(job.id, hostId, {}, job.lease_token), true);
    const completed = await watchState();
    assert.deepEqual(completed.state.frontier?.[0], positions);
    assert.equal(completed.state.cursor, "");
    assert.equal(completed.last_error, null);
    assert.equal(completed.state.failures, 0);

    const unchanged = await scheduledCheck();
    await assert.rejects(() => run(unchanged), waiting);
    const [next] = await claim();
    assert.equal(next.kind, "studio.knowledge_repository");
    assert.deepEqual(next.payload.positions, positions);
    assert.equal(await command("complete", { jobId: next.id, leaseToken: next.lease_token,
      result: { ...result, turns: [], positions: {}, redactions: 0 } }), true);
    assert.deepEqual(await run(unchanged), { accepted: true, changed: false });
    assert.deepEqual((await watchState()).state.frontier, completed.state.frontier);
    assert.equal((await watchState()).last_fingerprint, completed.last_fingerprint);
    assert.deepEqual(await claim(), []);
    assert.deepEqual(await agentRows(), [{ id: agent.id, status: "succeeded" }]);
    assert.equal(await queue.complete(unchanged.id, hostId, {}, unchanged.lease_token), true);

    await client.$executeRaw`DELETE FROM studio.studio_knowledge_agent_locations WHERE location_id=${loc}`;
    const disabled = await scheduledCheck();
    await assert.rejects(() => run(disabled), /The Knowledge agent is disabled for this Location/);
    assert.equal((await collectionRows()).length, 2);
    assert.equal(await queue.fail(disabled.id, hostId,
      { code: "knowledge_watch_collection", message: "Agent disabled", retryable: false }, disabled.lease_token), "failed");
    await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${loc})`;

    const revoked = await scheduledCheck();
    await assert.rejects(() => run(revoked), waiting);
    const [active] = await claim();
    await client.$executeRaw`
      DELETE FROM public."UserLocationRole" WHERE "locationId"=${loc}
        AND "userId"=(SELECT id FROM public."User" WHERE "clerkId"=${actor} AND "authRealm"='substo')`;
    assert.equal(await command("complete", { jobId: active.id, leaseToken: active.lease_token, result }), false);
    assert.deepEqual(await client.$queryRaw`
      SELECT status,result FROM studio.studio_jobs WHERE id=${active.id}::uuid`, [{ status: "cancelled", result: null }]);
    assert.deepEqual(await run(revoked), { obsolete: true });
    assert.deepEqual((await watchState()).state.frontier, completed.state.frontier);
    assert.deepEqual(await agentRows(), [{ id: agent.id, status: "succeeded" }]);
  } finally {
    await client.$disconnect();
  }
});
