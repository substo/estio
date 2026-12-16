import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { createCompanionResourceAdmission } from "../../lib/studio/companion/capacity";
import { createDeviceStudioQueue, deviceCall } from "../../lib/studio/companion/http-queue";
import { runKnowledgeEmbeddingBatch } from "../../lib/studio/companion/knowledge-embedding";
import { createKnowledgeAgentHandler } from "../../lib/studio/companion/knowledge-agent";
import { KnowledgeOllama } from "../../lib/studio/companion/knowledge-ollama";
import { createKnowledgeExtractionHandler, requestKnowledgeExtraction } from "../../lib/studio/worker/knowledge-extract";
import type { StudioJob } from "../../lib/studio/worker/queue";
import type { LocalTextAdapter } from "../../lib/studio/companion/providers";
import { createStudioDb } from "../../lib/studio/db";
import { deviceError } from "../../lib/studio/devices-http";
import { readDeviceCommand, type DeviceOperation } from "../../lib/studio/devices-policy";
import { executeKnowledgeAgentTool } from "../../lib/studio/knowledge-agent/device";
import { runStudioWorker } from "../../lib/studio/worker/runner";

const databaseUrl = process.env.STUDIO_TEST_DATABASE_URL;

test("resource admission and recovery preserve every numbered paste unit across restart and takeover", { skip: !databaseUrl, timeout: 60_000 }, async t => {
  const client = new PrismaClient({ datasourceUrl: databaseUrl! });
  const db = createStudioDb(client);
  const dir = await mkdtemp(join(tmpdir(), "estio-knowledge-recovery-"));
  const loc = `kb-worker-recovery-${randomUUID()}`, actor = "recovery-requester", teammate = "recovery-teammate";
  const submission = randomUUID();
  const report = '{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,"knowledgeAgentAnswerVersion":2,"knowledgeResourceVersion":1,"knowledgeAgentBudgetVersion":1,"deviceAiRouteVersion":1,"knowledgeAgentProviders":["codex"],"handlers":["studio.text_run","studio.knowledge_agent","studio.video_transcribe"],"video":{"ready":true}}';
  const lines = Array.from({ length: 3300 }, (_, i) =>
    `Orchard record ${String(i + 1).padStart(4, "0")} has a distinct export identifier and a timestamp.\n\n`);
  const passage = lines.join("");
  const firstDir = join(dir, "first");
  const partVisits: number[] = [];
  const receipts = new Map<number, string>();
  let expired: Record<string, unknown> | undefined;
  let committed: Record<string, unknown> | undefined;
  let nextFault: "drop" | "expire" | undefined;
  let offline = false;
  let videoReady = true;
  let dropScheduledClaim = false;
  let lostClaim: StudioJob | undefined;
  let onHeartbeat: (() => void) | undefined;
  let claims = 0;
  let replayed = 0;
  let clock = 0;
  let sample = { totalBytes: 8 * 1024 ** 3, freePercent: 12, swapUsedMb: 0, cpuLoad: 0.3, level: 2 };
  const resources = createCompanionResourceAdmission(async () => sample, { now: () => clock });
  async function sampleResources(changes: Partial<typeof sample>) {
    sample = { ...sample, ...changes };
    clock += 5000;
    await resources.refresh();
  }
  let onFirstTakeover: (() => Promise<void>) | undefined;

  const select = async <T>(query: Prisma.Sql): Promise<T> => (await client.$queryRaw<T[]>(query))[0];
  const createMac = async (account: string, inbox: string) => {
    const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const code = Array.from(randomBytes(8), byte => alphabet[byte % alphabet.length]).join("");
    const token = "studio_device_" + randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(token).digest("hex");
    const { device } = await select<{ device: string }>(Prisma.sql`SELECT public.test_knowledge_agent_pair(${loc},${account},${code},${hash}) AS device`);
    await client.$executeRaw`UPDATE studio.studio_devices SET report=report||${report}::jsonb WHERE id=${device}::uuid`;
    const credentials = { origin: "http://localhost", token };
    const command = (operation: string, body: Record<string, unknown>) => {
      const auth = { p_token_hash: hash, p_app: "substo", p_estio_authorized_by: null };
      if (operation === "knowledge_embedding_claim") return db.call("studio_poll_knowledge_embeddings", auth);
      if (operation === "knowledge_embedding_return") return db.call("studio_return_knowledge_embeddings", { ...auth, p_body: body });
      const args = { ...auth, p_body: body, p_observed: null };
      return operation === "claim_scheduled" ? db.call("studio_claim_scheduled_device", args)
        : db.call("studio_priority_device_command", { ...args, p_operation: operation });
    };
    const fetcher: typeof fetch = async (url, init) => {
      assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${token}`);
      const operation = new URL(String(url)).pathname.split("/").at(-1) as DeviceOperation;
      const body = readDeviceCommand(operation, JSON.parse(String(init?.body)));
      if (operation === "heartbeat") {
        await client.$executeRaw`UPDATE studio.studio_devices SET seen_at=clock_timestamp(),
          report=(report-'knowledgeBackgroundWait')||${JSON.stringify(body.report)}::jsonb WHERE id=${device}::uuid`;
        onHeartbeat?.();
        return Response.json({ ok: true, data: null });
      }
      if (offline) throw new Error("fixture disconnected");
      if (operation === "claim" || operation === "claim_scheduled") claims++;
      const fault = operation === "complete" && committed?.leaseToken !== body.leaseToken ? nextFault : undefined;
      if (fault) nextFault = undefined;
      if (fault === "expire") {
        expired = body;
        await client.$executeRaw`UPDATE studio.studio_jobs SET lease_expires_at=clock_timestamp()-interval '1 second'
          WHERE id=${String(body.jobId)}::uuid`;
      }
      let data;
      try {
        data = operation === "knowledge_agent_tool" ? await executeKnowledgeAgentTool(db, hash, "substo", null, body) : await command(operation, body);
      } catch (error) {
        const problem = error as { code?: string };
        t.diagnostic(`Simulated ${operation} returned ${problem.code ?? "device error"}`);
        return deviceError(error);
      }
      if (operation === "claim_scheduled" && dropScheduledClaim) {
        dropScheduledClaim = false;
        lostClaim = (data as { jobs: StudioJob[] }).jobs[0];
        throw new Error("fixture lost the claim response");
      }
      if (fault === "drop") {
        assert.equal(data, true);
        committed = body;
        throw new Error("fixture lost the completion response");
      }
      if (operation === "complete" && committed?.leaseToken === body.leaseToken) {
        assert.equal(data, true);
        replayed++;
      }
      return Response.json({ ok: true, data });
    };
    return { device, credentials, command, fetcher, queue: () => createDeviceStudioQueue(credentials, {
      knowledgeAgentReady: () => true, videoReady: () => videoReady, fetcher, knowledgeCompletionDirectory: inbox,
      capabilities: () => ({ ...JSON.parse(report), knowledgeBackgroundWait: resources.waitReason() }),
    }) };
  };
  try {
    await client.$executeRaw`SELECT studio.studio_create_substo_location(${loc},'Recovery fixture',${actor})`;
    const { subject } = await select<{ subject: string }>(Prisma.sql`SELECT (studio.studio_create_knowledge_subject(${loc},'substo',${actor},
      gen_random_uuid(),'Recovery fixture','product',ARRAY['feature'])->>'topicId') AS subject`);
    const { changedTopic } = await select<{ changedTopic: string }>(Prisma.sql`SELECT (studio.studio_create_knowledge_topic(${loc},'substo',${actor},
      gen_random_uuid(),${subject}::uuid,${subject}::uuid,'Recovered exports')->>'topicId') AS "changedTopic"`);
    await client.$executeRaw`INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
      VALUES(${loc},'substo',${teammate},'admin')`;
    await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${loc})`;
    const first = await createMac(actor, firstDir);
    const second = await createMac(teammate, join(dir, "second"));
    await client.$executeRaw`SELECT studio.studio_queue_knowledge_intake(${loc},'substo',${actor},${subject}::uuid,${subject}::uuid,
      ${submission}::uuid,convert_to(${passage},'UTF8'),${passage})`;
    const { jobId, version, units } = await select<{ jobId: string; version: string; units: number }>(Prisma.sql`
      SELECT r.job_id AS "jobId",r.version_id AS version,
        (SELECT count(*)::int FROM studio.studio_knowledge_paste_units u WHERE (u.location_id,u.version_id)=(r.location_id,r.version_id)) AS units
      FROM studio.studio_knowledge_paste_runs r WHERE r.submission_id=${submission}::uuid`);
    assert.ok(units >= 8);
    await client.$executeRaw`SELECT studio.studio_set_knowledge_ai_limits(
      ${loc},'substo',${actor},0,NULL,NULL,NULL,false,192000,600,0)`;
    await client.$executeRaw`UPDATE studio.studio_devices SET
      desired_config=jsonb_set(desired_config,'{features,transcription}','true')||'{"models":["multilingual-e5-small"]}',
      report=report||'{"healthy":true,"knowledgeEmbeddingProfile":"e5-onnx-cpu-v1"}' WHERE id=${first.device}::uuid`;
    const record = randomUUID();
    await client.$executeRaw`INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
      VALUES(${loc},${record}::uuid,'reference','Synthetic orchard talk','{"url":"https://www.youtube.com/watch?v=aaaaaaaaaaa","platform":"YouTube"}')`;
    const { video } = await select<{ video: string }>(Prisma.sql`SELECT studio.studio_enqueue_video_transcription(
      ${loc},'substo',${actor},jsonb_build_object('requestKey','pressure-video','recordId',${record}::uuid,'origin','paste'))->>'jobId' AS video`);
    assert.ok(video);
    const { ask } = await select<{ ask: string }>(Prisma.sql`SELECT studio.studio_ask_knowledge(
      ${loc},'substo',${actor},gen_random_uuid(),${subject}::uuid,NULL,'Where are the stored crop weights?','subject',NULL,2)->>'jobId' AS ask`);
    const run = async (mac: typeof first, workerId: string, stopAfter: number, targetTopicId = subject) => {
      const quit = new AbortController();
      let reported = 0;
      const events: unknown[] = [];
      const adapter: LocalTextAdapter = {
        provider: "codex",
        readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
        async generate(request) {
          if (mac === second && onFirstTakeover) {
            const check = onFirstTakeover;
            onFirstTakeover = undefined;
            await check();
          }
          const socket = createConnection(request.knowledgeAgent!.args.at(-1)!);
          const lines = createInterface({ input: socket });
          try {
            const call = async (name: string, args: object) => {
              const reply = once(lines, "line");
              socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) + "\n");
              const [bytes] = await reply;
              const response = JSON.parse(JSON.parse(String(bytes)).result.content[0].text);
              assert.equal(response.error, undefined, name);
              return response;
            };
            if (request.knowledgeAgent?.tools.includes("submit_answer")) {
              const active = resources.acquire();
              assert.equal(active.mode, "light", "Hidden maintenance cannot claim the heavy slot during Ask AI");
              active.release();
              // Admit the diagnostic during the Ask lease. Before Ask is eligible the worker
              // can legitimately claim a light job, but this fixture only handles Knowledge.
              const { diagnostic } = await select<{ diagnostic: string }>(Prisma.sql`SELECT (studio.studio_enqueue_job(
                ${loc},'studio.diagnostic','{}','pressure-light',${actor},1)).id AS diagnostic`);
              await client.$executeRaw`UPDATE studio.studio_jobs SET execution_target='device',device_id=${first.device}::uuid
                WHERE id=${diagnostic}::uuid`;
              const otherQueue = mac.queue();
              const [light] = await otherQueue.claim("recovery-light", 1, 120, "normal");
              assert.equal(light?.id, diagnostic, "The database admits only the light check during the Ask lease");
              assert.equal(otherQueue.canRunMaintenance?.(), false);
              assert.equal(await otherQueue.complete(light.id, "recovery-light", { ok: true }, light.lease_token), true);
              assert.deepEqual(await otherQueue.claim("recovery-other-worker", 1, 120, "normal"), []);
              assert.equal(otherQueue.canRunMaintenance?.(), false);
              await sampleResources({ level: 4, freePercent: 5 });
              assert.equal(request.signal?.aborted, false, "Mac pressure must not cancel an active provider request");
              await new Promise<void>(resolve => { onHeartbeat = resolve; });
              onHeartbeat = undefined;
              await call("search_knowledge", { query: "stored crop weights" });
              assert.equal((await call("submit_answer", { outcome: "unknown", claims: [] })).answerStaged, true);
              request.onUsage?.({ input: 400, cached: 10, output: 100 });
              return request.validate("answer staged");
            }
            const { ordinal, partId, text } = await call("read_source_chunk", { sourceRevisionId: version });
            partVisits.push(ordinal);
            const quote: string = text.trim().split("\n\n").at(-1);
            assert.match(quote, /^Orchard record \d{4}/);
            await call("search_knowledge", { query: quote });
            const proposal = { requestKey: "indexed-record", operation: "add", targetTopicId, baseVersions: {},
              text: quote, independentClaims: [quote], reason: "The numbered source supplies this record.",
              evidenceRefs: [{ chunkId: partId, quote }],
              levels: { headline: "Indexed orchard export", bullets: ["Record identifier", "Export field", "Source entry"].map(label =>
                ({ text: `**${label}:** ${quote}`, citations: [0] })), sentenceSpans: [{ start: 0, end: quote.length, citations: [0] }] },
            };
            const { proposalId } = await call("propose_paste_change", proposal);
            assert.equal((await call("propose_paste_change", proposal)).proposalId, proposalId);
            if (receipts.has(ordinal)) assert.equal(receipts.get(ordinal), proposalId, "A new device changed the unit receipt ID");
            receipts.set(ordinal, proposalId);
            await call("complete_intake", { processedPartIds: [partId], proposalIds: [proposalId] });
            request.onUsage?.({ input: ordinal < 2 ? 95_900 : 400, cached: 10, output: 100 });
            return request.validate("section_ready");
          } catch (error) {
            events.push({ fixtureError: error instanceof Error ? error.message : String(error) });
            throw error;
          } finally { lines.close(); socket.destroy(); }
        },
      };
      const handler = createKnowledgeAgentHandler({ adapter: () => adapter, usage: async () => ({}), credentials: mac.credentials,
        deviceId: mac.device, enabled: () => true, fetcher: mac.fetcher, trace: summary => events.push(summary) });
      const queue = mac.queue();
      const timeout = setTimeout(() => quit.abort(), 15_000);
      try {
        await runStudioWorker({
          queue: {
            ...queue,
            // The Ask fixture makes its own light claim to inspect and complete the diagnostic.
            claim: (worker, limit, leaseSeconds, mode) => workerId === "recovery-answer" && mode === "light"
              ? Promise.resolve([]) : queue.claim(worker, limit, leaseSeconds, mode),
          },
          handlers: { "studio.knowledge_agent": handler }, workerId,
          concurrency: 1, pollMs: 5, idlePollMaxMs: 20, heartbeatMs: 50, signal: quit.signal,
          resourceAdmission: resources,
          log(event) {
            events.push(event);
            if (["job_succeeded", "job_lease_lost", "job_completion_pending", "job_failed"].includes(String(event.event))
              && ++reported === stopAfter) quit.abort();
          },
        });
      } finally { clearTimeout(timeout); }
      assert.ok(!events.some(event => (event as { event: string }).event === "job_failed"), JSON.stringify(events.slice(-4)));
      assert.equal(reported, stopAfter, JSON.stringify(events.slice(-4)));
      return events;
    };

    await sampleResources({});
    assert.equal(resources.waitReason(), "memory_pressure");
    const answered = await run(first, "recovery-answer", 1);
    assert.ok(answered.some(event => (event as { jobId?: string }).jobId === ask));
    const { state, attempts, wait } = await select<{ state: string; attempts: number; wait: string }>(Prisma.sql`
      SELECT status AS state,attempts,studio.studio_paste_job_wait(location_id,id) AS wait FROM studio.studio_jobs WHERE id=${jobId}::uuid`);
    assert.deepEqual({ state, attempts, wait }, { state: "queued", attempts: 0, wait: "resources" });
    assert.deepEqual(partVisits, []);
    const { videoAttempts } = await select<{ videoAttempts: number }>(Prisma.sql`SELECT attempts AS "videoAttempts" FROM studio.studio_jobs WHERE id=${video}::uuid`);
    assert.equal(videoAttempts, 0);
    await sampleResources({ level: 1, freePercent: 62 });
    await sampleResources({});
    assert.equal(resources.waitReason(), "memory_pressure");
    await sampleResources({});
    assert.equal(resources.waitReason(), undefined);
    const videoQueue = first.queue();
    assert.deepEqual(await videoQueue.claim("recovery-probe", 1, 120, "interactive"), []);
    assert.equal(videoQueue.canRunMaintenance?.(), true, "An idle slot can refresh readiness ahead of background work");
    dropScheduledClaim = true;
    await assert.rejects(videoQueue.claim("recovery-video", 1, 120, "normal"), /device_claim_scheduled_failed/);
    const videoLease = lostClaim!;
    assert.equal(videoLease?.id, video, "The waiting video takes a normal lease after stable recovery");
    assert.deepEqual(await videoQueue.claim("recovery-overlap", 1, 120, "normal"), []);
    assert.equal(videoQueue.canRunMaintenance?.(), false);
    assert.equal(await first.command("knowledge_embedding_claim", {}), null);
    assert.equal(await videoQueue.extend(video, "recovery-video", 120, videoLease.lease_token), true);
    assert.equal(await videoQueue.fail(video, "recovery-video", { code: "fixture_stop", message: "Synthetic fixture complete.", retryable: false }, videoLease.lease_token), "failed");
    videoReady = false;
    await run(first, "recovery-first", 1);
    let embeddingBatches = 0;
    await runKnowledgeEmbeddingBatch(first.credentials, {
      async encode(kind, passages) {
        embeddingBatches++;
        assert.equal(kind, "passage");
        assert.ok(passages.length >= 1 && passages.length <= 8);
        const queue = first.queue();
        assert.deepEqual(await queue.claim("recovery-during-e5", 1, 120, "normal"), []);
        assert.equal(queue.canRunMaintenance?.(), false);
        return passages.map(() => [1, ...Array<number>(383).fill(0)]);
      },
    }, () => true, new AbortController().signal,
    (origin, token, operation, body, schema) => deviceCall(origin, token, operation, body, schema, { fetcher: first.fetcher }));
    assert.equal(embeddingBatches, 1);
    const { vectorCount } = await select<{ vectorCount: number }>(Prisma.sql`SELECT count(*)::int AS "vectorCount"
      FROM studio.studio_knowledge_embedding_vectors WHERE location_id=${loc}`);
    assert.ok(vectorCount >= 1 && vectorCount <= 8);
    nextFault = "drop";
    const dropped = await run(first, "recovery-first", 1);
    assert.ok(dropped.some(event => (event as { event: string }).event === "job_completion_pending"));
    assert.deepEqual(await readdir(firstDir), [`${committed!.leaseToken}.json`]);
    assert.deepEqual(partVisits, [0, 1]);
    const budget = await select<{ status: string; done: number; left: number; reason: string }>(Prisma.sql`
      SELECT j.status,r.next_ordinal AS done,j.knowledge_tokens_left AS "left",n.reason
      FROM studio.studio_jobs j JOIN studio.studio_knowledge_paste_runs r ON r.job_id=j.id AND r.location_id=j.location_id
      JOIN studio.studio_knowledge_stop_notices n ON (n.location_id,n.job_id)=(j.location_id,j.id)
      WHERE j.id=${jobId}::uuid`);
    assert.deepEqual(budget, { status: "failed", done: 2, left: 0, reason: "knowledge_budget_exhausted" });
    const requestId = randomUUID();
    const authorization = () => db.call<{ jobId: string; continuedFrom: number; previousRemainingTokens: number }>("studio_authorize_knowledge_paste_budget", {
      p_location: loc, p_app: "substo", p_user: actor, p_job: jobId, p_request: requestId,
    });
    await assert.rejects(db.call("studio_authorize_knowledge_paste_budget", {
      p_location: loc, p_app: "substo", p_user: teammate, p_job: jobId, p_request: randomUUID(),
    }), { code: "42501" });
    await client.$executeRaw`SELECT studio.studio_set_knowledge_ai_limits(
      ${loc},'substo',${actor},0,NULL,NULL,NULL,false,1500000,600,0)`;
    const grant = await authorization();
    assert.equal(grant.jobId, jobId);
    assert.equal(grant.continuedFrom, 2);
    assert.equal(grant.previousRemainingTokens, 0);
    assert.deepEqual(await authorization(), grant);
    await assert.rejects(db.call("studio_authorize_knowledge_paste_budget", {
      p_location: loc, p_app: "substo", p_user: actor, p_job: jobId, p_request: randomUUID(),
    }), { code: "KA012" });
    const priorClaims = claims;
    offline = true;
    await assert.rejects(first.queue().claim("recovery-offline", 1, 120), /completion_pending/);
    assert.equal(claims, priorClaims);
    offline = false;
    await sampleResources({ level: 4, freePercent: 5 });
    assert.deepEqual(await first.queue().claim("recovery-pressure", 1, 120, "light"), []);
    assert.equal(replayed, 1, "Replay must complete without reserving the heavy slot");
    await sampleResources({ level: 1, freePercent: 62 });
    await sampleResources({});
    await sampleResources({});
    nextFault = "expire";
    await run(first, "recovery-restarted", 1);
    assert.equal(replayed, 1);
    assert.deepEqual(await readdir(firstDir), []);
    assert.deepEqual(partVisits, [0, 1, 2]);
    assert.equal(await first.command("complete", expired!), false);
    await client.$executeRaw`SELECT studio.studio_set_knowledge_subscription_optin(${loc},'substo',${teammate},true)`;
    await client.$executeRaw`UPDATE studio.studio_devices SET paused=true WHERE id=${first.device}::uuid`;
    onFirstTakeover = async () => {
      assert.equal(await first.command("complete", expired!), false);
      assert.equal(await first.command("complete", committed!), true);
      assert.equal(await first.command("complete", { ...committed!, workerId: "other-worker" }), false);
      assert.equal(await second.command("complete", committed!), false);
    };
    await run(second, "recovery-takeover", units - 2, changedTopic);

    assert.deepEqual(partVisits, [0, 1, 2, ...Array.from({ length: units - 2 }, (_, i) => i + 2)]);
    const { status, covered, applied, distinct, last, reconstructed } = await select<{
      status: string; covered: number; applied: number; distinct: number; last: string; reconstructed: string;
    }>(Prisma.sql`
      SELECT j.status,count(*)::int AS covered,count(c.id)::int AS applied,count(DISTINCT c.id)::int AS distinct,
        (array_agg(p.value#>>'{input,evidenceRefs,0,quote}' ORDER BY s.ordinal DESC))[1] AS last,
        convert_from(string_agg(u.body,''::bytea ORDER BY s.ordinal),'UTF8') AS reconstructed
      FROM studio.studio_jobs j
      JOIN studio.studio_knowledge_paste_runs r ON r.job_id=j.id AND r.location_id=j.location_id
      JOIN studio.studio_knowledge_paste_sections s ON (s.location_id,s.version_id)=(r.location_id,r.version_id)
      JOIN studio.studio_knowledge_paste_units u ON (u.location_id,u.version_id,u.ordinal)=(s.location_id,s.version_id,s.ordinal)
      CROSS JOIN LATERAL jsonb_array_elements(s.outcomes->'proposals') p(value)
      LEFT JOIN studio.studio_knowledge_changes c ON c.location_id=r.location_id AND c.idempotency_key=p.value->>'proposalId'
        AND c.actor_clerk_user_id=${actor} AND c.status='applied'
      WHERE j.id=${jobId}::uuid GROUP BY j.status`);
    assert.equal(status, "succeeded");
    assert.equal(covered, units);
    assert.equal(applied, units);
    assert.equal(distinct, units);
    assert.equal(last, lines.at(-1)!.trim());
    assert.equal(reconstructed === passage, true, "The checkpointed units must reconstruct the whole source");
    const { receiptsSaved, abandoned, notices, stops, moved, charges } = await select<{
      receiptsSaved: number; abandoned: number; notices: number; stops: number; moved: number; charges: number;
    }>(Prisma.sql`
      SELECT count(*) FILTER (WHERE completion_hash IS NOT NULL AND input_tokens IN (400,95900) AND output_tokens=100)::int AS "receiptsSaved",
        count(*) FILTER (WHERE completion_hash IS NULL AND elapsed_ms IS NOT NULL)::int AS abandoned,
        (SELECT count(*)::int FROM studio.studio_knowledge_change_notices WHERE job_id=${jobId}::uuid) AS notices,
        (SELECT count(*)::int FROM studio.studio_knowledge_stop_notices WHERE job_id=${jobId}::uuid) AS stops,
        (SELECT count(*)::int FROM studio.studio_knowledge_statements WHERE location_id=${loc} AND topic_id=${changedTopic}::uuid) AS moved,
        (SELECT count(*)::int FROM studio.studio_ai_usage WHERE location_id=${loc}) AS charges
      FROM studio.studio_knowledge_run_usage WHERE job_id=${jobId}::uuid`);
    t.diagnostic(`${lines.length} numbered records, ${units} complete sections, ${receiptsSaved} usage receipts, ${abandoned} expired lease, ${charges} API charges`);
    assert.deepEqual({ receiptsSaved, abandoned, notices, stops, moved, charges }, {
      receiptsSaved: units, abandoned: 1, notices: 1, stops: 1, moved: units - 2, charges: 0,
    });
  } finally {
    await client.$disconnect();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Ollama processes a pinned paste through the real lease, tool and credit boundaries", { skip: !databaseUrl, timeout: 20_000 }, async () => {
  const client = new PrismaClient({ datasourceUrl: databaseUrl! });
  const db = createStudioDb(client);
  const loc = `kb-local-${randomUUID()}`, actor = "local-owner";
  const model = "orchard:4b", digest = "a".repeat(64), context = 96_000;
  const quote = "The synthetic orchard journal exports its seed counts as CSV.";
  const submission = randomUUID();
  const select = async <T>(query: Prisma.Sql): Promise<T> => (await client.$queryRaw<T[]>(query))[0];
  const createMac = async (account: string) => {
    const token = "studio_device_" + randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(token).digest("hex");
    const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const code = Array.from(randomBytes(8), byte => alphabet[byte % alphabet.length]).join("");
    const { device } = await select<{ device: string }>(Prisma.sql`SELECT public.test_knowledge_agent_pair(${loc},${account},${code},${hash}) AS device`);
    const report = { knowledgeAgentVersion: 1, knowledgeAgentPasteVersion: 2, knowledgeAgentBudgetVersion: 1, deviceAiRouteVersion: 1,
      knowledgeAgentProviders: ["codex"], handlers: ["studio.text_run", "studio.knowledge_agent"], knowledgeOllamaModels: [{ name: model, digest, context }] };
    await client.$executeRaw`UPDATE studio.studio_devices SET report=report||${JSON.stringify(report)}::jsonb WHERE id=${device}::uuid`;
    const credentials = { origin: "http://localhost", token };
    const command = <T>(operation: string, body: Record<string, unknown>) => db.call<T>("studio_priority_device_command", {
      p_token_hash: hash, p_app: "substo", p_operation: operation, p_body: body, p_estio_authorized_by: null, p_observed: null,
    });
    const fetcher: typeof fetch = async (url, init) => {
      assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${token}`);
      const operation = new URL(String(url)).pathname.split("/").at(-1) as DeviceOperation;
      const body = readDeviceCommand(operation, JSON.parse(String(init?.body)));
      try {
        const data = operation === "knowledge_agent_tool" ? await executeKnowledgeAgentTool(db, hash, "substo", null, body) : await command(operation, body);
        return Response.json({ ok: true, data });
      } catch (error) { return deviceError(error); }
    };
    const claim = () => command<StudioJob[]>("claim", { workerId: device, limit: 1, leaseSeconds: 120, knowledgeAgentReady: true });
    return { device, credentials, command, fetcher, claim };
  };
  try {
    await client.$executeRaw`SELECT studio.studio_create_substo_location(${loc},'Local paste fixture',${actor})`;
    const { subject } = await select<{ subject: string }>(Prisma.sql`SELECT (studio.studio_create_knowledge_subject(${loc},'substo',${actor},
      gen_random_uuid(),'Local paste fixture','product',ARRAY['feature'])->>'topicId') AS subject`);
    await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${loc})`;
    await client.$executeRaw`INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
      VALUES(${loc},'substo','local-teammate','admin')`;
    const own = await createMac(actor), other = await createMac("local-teammate");
    await client.$executeRaw`SELECT studio.studio_set_knowledge_subscription_optin(${loc},'substo','local-teammate',true)`;
    await client.$executeRaw`INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES('LOCATION',${loc},'location.ai',
      ${JSON.stringify({ aiRouting: { chain: [{ kind: "device_codex" }, { kind: "device_ollama", model }, { kind: "openai_key" }] } })}::jsonb)`;
    const enqueue = (localOnly: boolean) => db.call<string>("studio_queue_knowledge_intake", {
      p_location: loc, p_app: "substo", p_actor: actor, p_subject: subject, p_topic: subject, p_submission: submission,
      p_content: "\\x" + Buffer.from(quote).toString("hex"), p_display: quote, p_local_only: localOnly,
    });
    assert.equal(await enqueue(true), submission);
    assert.equal(await enqueue(true), submission);
    await assert.rejects(enqueue(false), { code: "22023" });
    assert.deepEqual(await other.claim(), []);
    const mixed = () => select<{ kinds: string[] }>(Prisma.sql`SELECT ARRAY(SELECT s->>'kind' FROM
      jsonb_array_elements(studio.studio_paste_device_route(d,${actor},false)->'candidates') s) AS kinds
      FROM studio.studio_devices d WHERE d.id=${own.device}::uuid`);
    assert.deepEqual((await mixed()).kinds, ["device_codex", "device_ollama"]);
    await client.$executeRaw`UPDATE public.settings_documents SET payload=jsonb_set(payload,'{aiRouting,chain}',
      ${JSON.stringify([{ kind: "device_ollama", model }, { kind: "device_codex" }, { kind: "openai_key" }])}::jsonb)
      WHERE scope_id=${loc}`;
    assert.deepEqual((await mixed()).kinds, ["device_ollama", "device_codex"]);
    const [firstLease] = await own.claim();
    assert.equal(firstLease.payload.requiredDeviceId, own.device);
    assert.deepEqual((firstLease.route as { candidates: Array<{ kind: string }> }).candidates.map(c => c.kind), ["device_ollama"]);
    const sibling = await createMac(actor);
    await client.$executeRaw`UPDATE studio.studio_jobs SET lease_expires_at=clock_timestamp()-interval '1 second'
      WHERE id=${firstLease.id}::uuid`;
    assert.deepEqual(await sibling.claim(), [], "A newer Mac for the same requester cannot take over a pinned paste");
    assert.deepEqual(await other.claim(), []);
    const [lease] = await own.claim();
    assert.equal(lease.id, firstLease.id);
    assert.notEqual(lease.lease_token, firstLease.lease_token);

    let cloudDisabled = false;
    let chatCalls = 0;
    const ollama = new KnowledgeOllama(async (url, init) => {
      assert.equal(new URL(String(url)).origin, "http://127.0.0.1:11434");
      assert.equal(init?.redirect, "error");
      const path = new URL(String(url)).pathname;
      if (path === "/api/status") return Response.json({ cloud: { disabled: cloudDisabled } });
      if (path === "/api/version") return Response.json({ version: "0.99.0" });
      if (path === "/api/tags") return Response.json({ models: [{ name: model, digest, size: 2 ** 30 }] });
      if (path === "/api/show") return Response.json({ capabilities: ["completion"], model_info: { "general.architecture": "orchard", "orchard.context_length": context, "orchard.block_count": 24, "orchard.attention.head_count": 8, "orchard.attention.head_count_kv": 2, "orchard.embedding_length": 1024 } });
      assert.equal(path, "/api/chat");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, model);
      assert.equal(body.keep_alive, 0);
      assert.equal(body.stream, false);
      assert.equal(body.truncate, false);
      assert.equal(body.shift, false);
      if (body.format.properties.ready) {
        assert.match(body.messages[0].content, /Synthetic format check/);
        return Response.json({ model, done: true, done_reason: "stop", message: { content: '{"ready":true}' }, prompt_eval_count: 20, eval_count: 6 });
      }
      assert.ok(body.format.properties.tool.enum.includes("complete_intake"));
      assert.ok(!body.format.properties.tool.enum.includes("read_code"));
      assert.match(body.messages[2].content, /synthetic orchard journal/);
      const { result: section } = JSON.parse(body.messages[2].content);
      let value;
      switch (++chatCalls) {
        case 1: value = { tool: "search_knowledge", input: { query: quote } }; break;
        case 2: value = { tool: "propose_paste_change", input: { requestKey: "orchard", operation: "add",
          targetTopicId: subject, baseVersions: {}, text: quote, independentClaims: [quote], reason: "Synthetic evidence",
          evidenceRefs: [{ chunkId: section.partId, quote }],
          levels: { headline: "Orchard export", bullets: ["Orchard journal", "Seed counts", "CSV export"].map(label =>
            ({ text: `**${label}:** ${quote}`, citations: [0] })), sentenceSpans: [{ start: 0, end: quote.length, citations: [0] }] },
        } }; break;
        case 3: {
          const { result: proposal } = JSON.parse(body.messages.at(-1).content);
          assert.ok(proposal.proposalId);
          value = { tool: "complete_intake", input: { processedPartIds: [section.partId], proposalIds: [proposal.proposalId] } };
          break;
        }
        default: throw new Error("Unexpected local dispatch");
      }
      return Response.json({ model, done: true, done_reason: "stop", message: { content: JSON.stringify(value) }, prompt_eval_count: 600, eval_count: 50 });
    });
    const handler = createKnowledgeAgentHandler({ ollama, credentials: own.credentials, deviceId: own.device, enabled: () => true,
      fetcher: own.fetcher, usage: async () => ({}), adapter: () => { throw new Error("Vendor dispatch for local-only paste"); } });
    const work = { workerId: own.device, signal: new AbortController().signal };
    await assert.rejects(handler(lease, work), { code: "local_model_unavailable" });
    assert.equal(chatCalls, 0);
    cloudDisabled = true;
    const output = await handler(lease, work);
    assert.equal(output.provider, "ollama");
    assert.equal(output.actualModel, model);
    const complete = { workerId: work.workerId, jobId: lease.id, leaseToken: lease.lease_token, result: output };
    assert.equal(await other.command("complete", complete), false);
    assert.equal(await own.command("complete", { ...complete, leaseToken: firstLease.lease_token }), false);
    await assert.rejects(own.command("complete", { ...complete, result: { ...output, actualModel: "unadmitted:4b" } }), { code: "KA007" });
    assert.equal(await own.command("complete", complete), true);
    assert.equal(await own.command("complete", complete), true);
    const receipt = await select(Prisma.sql`SELECT provider,model,input_tokens,output_tokens FROM studio.studio_knowledge_run_usage
      WHERE job_id=${lease.id}::uuid AND completion_hash IS NOT NULL`);
    assert.deepEqual(receipt, { provider: "ollama", model, input_tokens: 1800, output_tokens: 150 });
    const facts = await select(Prisma.sql`SELECT
      (SELECT count(*)::int FROM studio.studio_ai_usage WHERE location_id=${loc}) AS charges,
      (SELECT count(*)::int FROM studio.studio_knowledge_changes WHERE location_id=${loc} AND status='pending') AS pending,
      (SELECT count(*)::int FROM studio.studio_knowledge_statements WHERE location_id=${loc}) AS published`);
    assert.deepEqual(facts, { charges: 0, pending: 1, published: 0 });
  } finally { await client.$disconnect(); }
});

test("authorized Knowledge extraction falls through to the metered OpenAI transport and retains unknown holds", { skip: !databaseUrl, timeout: 20_000 }, async () => {
  const client = new PrismaClient({ datasourceUrl: databaseUrl! });
  const db = createStudioDb(client);
  const loc = `kb-paid-extraction-${randomUUID()}`, actor = "extraction-owner";
  const select = async <T>(query: Prisma.Sql): Promise<T> => (await client.$queryRaw<T[]>(query))[0];
  let lost = false, calls = 0;
  try {
    await client.$executeRaw`SELECT studio.studio_create_substo_location(${loc},'Extraction fixture',${actor})`;
    await client.$executeRaw`INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES('LOCATION',${loc},'location.ai',
      '{"aiRouting":{"chain":[{"kind":"device_codex"},{"kind":"openai_key"}]}}')`;
    await client.$executeRaw`INSERT INTO public.settings_secrets VALUES('LOCATION',${loc},'location.ai','openai_api_key')`;
    const enqueue = async () => {
      const record = randomUUID();
      await client.$executeRaw`INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
        VALUES(${loc},${record}::uuid,'reference','Synthetic notes','{"notes":"The orchard exports seed counts."}')`;
      return db.call<{ jobId: string; reviewId: string }>("studio_enqueue_routed_text_run", {
        p_location_id: loc, p_actor_app: "substo", p_clerk_user_id: actor, p_workflow: "knowledge_extract",
        p_command: { requestId: randomUUID(), sourceId: record, expectedVersion: 1, mode: "record_text",
          inputId: "notes", startUnit: 0, unitCount: 1, focus: "",
          route: { requested: { kind: "device_codex", model: null }, candidates: [{ kind: "device_codex" }, { kind: "openai_key" }] } },
      });
    };
    const workerId = "synthetic-extraction";
    const work = { workerId, signal: new AbortController().signal };
    const handler = createKnowledgeExtractionHandler({ db, loadKey: async () => "synthetic-transport-only",
      generate: (snapshot, key, signal) => requestKnowledgeExtraction(snapshot, key, signal, async (url, init) => {
        calls++;
        assert.equal(String(url), "https://api.openai.com/v1/responses");
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer synthetic-transport-only");
        const request = JSON.parse(String(init?.body));
        assert.deepEqual(request.tools, []);
        assert.equal(request.store, false);
        assert.equal(request.text.format.strict, true);
        assert.ok("units" in snapshot);
        assert.match(snapshot.units[0].text, /orchard/);
        if (lost) throw new Error("Synthetic transport lost response");
        return Response.json({ id: "resp_paid_fixture", status: "completed", model: request.model, service_tier: "default",
          usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } },
          output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ findings: [] }) }] }],
        });
      }) });
    await client.$executeRaw`SELECT studio.studio_set_ai_limits(${loc},'substo',${actor},50000,NULL,NULL,NULL,false)`;
    await assert.rejects(enqueue());
    assert.equal(calls, 0);
    await client.$executeRaw`SELECT studio.studio_set_ai_limits(${loc},'substo',${actor},50000,NULL,NULL,NULL,true)`;
    const start = async () => {
      const route = await enqueue();
      const { job } = await select<{ job: StudioJob }>(Prisma.sql`
        UPDATE studio.studio_jobs j SET status='running',lease_token=gen_random_uuid(),lease_owner=${workerId},
          attempts=1,lease_expires_at=clock_timestamp()+interval '2 minutes' WHERE id=${route.jobId}::uuid
        RETURNING to_jsonb(j) AS job`);
      assert.equal((job.route as { actual: { kind: string } }).actual.kind, "openai_key");
      return job;
    };
    const first = await start();
    assert.deepEqual(await handler(first, work), { reviewId: first.payload.reviewId });
    assert.deepEqual(await handler(first, work), { reviewId: first.payload.reviewId, alreadyReviewed: true });
    lost = true;
    const next = await start();
    await assert.rejects(handler(next, work), { code: "ai_outcome_uncertain" });
    await assert.rejects(handler(next, work), { code: "ai_outcome_uncertain" });
    assert.equal(calls, 2);
    const rows = await client.$queryRaw`SELECT status,cost_micros FROM studio.studio_ai_usage WHERE location_id=${loc} ORDER BY status`;
    assert.deepEqual(rows, [{ status: "reserved", cost_micros: null }, { status: "settled", cost_micros: BigInt(20) }]);
  } finally { await client.$disconnect(); }
});
