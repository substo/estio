import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb, StudioDbError } from "../../lib/studio/db";
import { PAIRING_CODE_ALPHABET, readDeviceCommand, type DeviceOperation } from "../../lib/studio/devices-policy";
import { createKnowledgeWatchHandler } from "../../lib/studio/knowledge-watches-collector";
import { createKnowledgeAgentHandler } from "../../lib/studio/companion/knowledge-agent";
import { createKnowledgeConversationsHandler } from "../../lib/studio/companion/knowledge-conversations";
import { createLocalTextAdapter } from "../../lib/studio/companion/providers";
import { executeKnowledgeAgentTool } from "../../lib/studio/knowledge-agent/device";
import { StudioJobError } from "../../lib/studio/worker/handlers";
import { createDeviceStudioQueue } from "../../lib/studio/companion/http-queue";
import { conversationResult } from "../../lib/studio/knowledge-conversations-policy";
import { runStudioJob } from "../../lib/studio/worker/runner";
import { createDbStudioQueue, type StudioJob } from "../../lib/studio/worker/queue";

test("scheduled conversations compare and resume at whole exchanges under the real broker allowance", async t => {
  const url = process.env.STUDIO_TEST_DATABASE_URL;
  assert.ok(url);
  const client = new PrismaClient({ datasourceUrl: url });
  const db = createStudioDb(client);
  const queue = createDbStudioQueue(db);
  const loc = `scheduled-conversation-${randomUUID()}`;
  const actor = "scheduled-conversation-owner";
  const app = "substo";
  const home = await realpath(await mkdtemp(join(tmpdir(), "knowledge-scheduled-watch-")));
  const repoPath = join(home, "Orchard");
  const credentials = { origin: "https://fixture.invalid", token: "studio_device_" + randomBytes(32).toString("base64url") };
  const tokenHash = createHash("sha256").update(credentials.token).digest("hex");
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
    release: fields.version, startedAt: new Date().toISOString(), report: fields,
  });
  let legacyThreadPages = true;
  let readHead: unknown;
  let finalizationCalls = 0;
  let completionError: StudioDbError | undefined;
  const completeCommand = async (operation: DeviceOperation, body: Record<string, unknown>) => {
    try { return await command(operation, body); }
    catch (error) {
      if (operation === "complete" && error instanceof StudioDbError) completionError = error;
      throw error;
    }
  };
  const fetcher: typeof fetch = async (url, init) => {
    const operation = String(url).split("/").at(-1) as DeviceOperation;
    const body = JSON.parse(String(init?.body));
    if (operation === "knowledge_agent_tool" && body.tool === "complete_intake") finalizationCalls++;
    const data = operation === "knowledge_agent_tool"
      ? await executeKnowledgeAgentTool(db, tokenHash, app, null, readDeviceCommand(operation, body))
      : operation === "claim_scheduled"
        ? await db.call("studio_claim_scheduled_device", {
          p_token_hash: tokenHash, p_app: app, p_estio_authorized_by: null, p_observed: null,
          p_body: readDeviceCommand(operation, body),
        })
        : await completeCommand(operation, body);
    if (legacyThreadPages && operation === "knowledge_agent_tool" && body.tool === "read_thread"
      && data && typeof data === "object" && "parts" in data) {
      // a228ea1e sent the same read head on every page of the batch.
      if (!body.input?.cursor) readHead = (data as Record<string, unknown>).readHead;
      else Object.assign(data, { readHead });
    }
    return Response.json({ ok: true, data });
  };
  const macQueue = createDeviceStudioQueue(credentials, {
    fetcher, knowledgeRepositoryReady: () => true, knowledgeAgentReady: () => true,
  });
  const claim = () => macQueue.claim(workerId, 1, 90, "normal");
  const handler = createKnowledgeWatchHandler(db, { web: () => assert.fail("Unexpected web request") });
  const run = (job: StudioJob) => handler(job, { workerId: hostId, signal: new AbortController().signal });
  const waiting = (error: unknown) => error instanceof StudioJobError && error.code === "knowledge_watch_wait";
  const collectOnMac = createKnowledgeConversationsHandler({ enabled: () => true, repositories: () => [repoPath], home });
  const collect = async (job: StudioJob) => conversationResult.parse(await collectOnMac(job, { workerId, signal: new AbortController().signal }));
  const related = randomUUID();
  const firstQuote = "Orchard growing conditions, observation 1.";
  const revisionText = "The grower checks the soil before opening the vents.";
  const revisionQuote = "Orchard growing conditions, observation 36.\n" + revisionText;
  const completedBatches: { readHead: unknown; parts: string[]; outlineBytes: number; remaining: number; fanout: boolean }[] = [];
  let mcpFailure: unknown;
  let overLimit = false;
  let tryV2Revision = false;
  let revokeDuringComparison = false;
  const adapter = createLocalTextAdapter("codex", async ({ args, input }) => {
    const reply = (stdout: string) => ({ stdout, stderr: "" });
    if (args.includes("--version")) return reply("codex-cli 0.177.3");
    if (args.includes("--help")) return reply("--ignore-user-config --ignore-rules --ephemeral --output-schema --json");
    if (args.includes("status")) return reply("Logged in using ChatGPT");
    const prompt = JSON.parse(input!);
    assert.equal(prompt.sourceKind, "watch");
    assert.equal(prompt.budget.unitTokens, 96_000);
    assert.equal(prompt.budget.paidMicros, 0);
    assert.match(prompt.goal, /smaller limit/);
    const setting = (key: string) => JSON.parse(args.find(arg => arg.startsWith(key + "="))!.slice(key.length + 1));
    const skill = setting("developer_instructions");
    assert.match(skill, /Read every part of the selected source/);
    assert.match(skill, /Call read_thread first\. After its final page, read the outline/);
    assert.doesNotMatch(skill, /review mode\. Read the outline/);
    assert.doesNotMatch(skill, /^## (Learn from a stored paste|Read a source update|Set up a subject)$/m);
    const socket = createConnection(setting("mcp_servers.knowledge.args").at(-1));
    const lines = createInterface({ input: socket });
    const results = lines[Symbol.asyncIterator]();
    const events: object[] = [{ type: "turn.started" }];
    const rpc = async (name: string, args: object = {}) => {
      socket.write(JSON.stringify({ jsonrpc: "2.0", id: events.length, method: "tools/call", params: { name, arguments: args } }) + "\n");
      const { value } = await results.next();
      assert.ok(typeof value === "string", "The broker returned a JSON-RPC response");
      const envelope = JSON.parse(value);
      events.push({ type: "item.completed", item: { type: "mcp_tool_call", server: "knowledge", tool: name } });
      return JSON.parse(envelope.result.content[0].text);
    };
    try {
      const earlyOutline = await rpc("list_outline");
      assert.equal(earlyOutline.error, "incomplete_coverage");
      assert.match(earlyOutline.message, /Call read_thread first/);
      const first = await rpc("read_thread");
      assert.equal(first.error, undefined, first.message);
      const parts = [...first.parts];
      let budgetLeft = first.runBudgetRemaining;
      for (let cursor = first.nextCursor; cursor;) {
        const page = await rpc("read_thread", { cursor });
        assert.equal(page.error, undefined, page.message);
        assert.equal(page.readHead, undefined);
        const { runBudgetRemaining, ...content } = page;
        assert.ok(budgetLeft.contextBytes - runBudgetRemaining.contextBytes >
          Buffer.byteLength(JSON.stringify(content)) + Buffer.byteLength(JSON.stringify({ cursor })));
        budgetLeft = runBudgetRemaining;
        parts.push(...page.parts);
        cursor = page.nextCursor;
      }
      assert.equal(new Set(parts.map(part => part.partId)).size, parts.length);
      // The giant exchange consumes more of its allowance. Follow the same
      // read-budget guidance a model receives and keep that comparison focused.
      const fanout = budgetLeft.readBytes >= 22_000;
      t.diagnostic(`Source read complete. ${parts.length} parts, ${budgetLeft.readBytes} read bytes, ${fanout ? "dense" : "focused"} comparison.`);
      const outline = await rpc("list_outline", { depth: 1 });
      assert.equal(outline.error, undefined, outline.message);
      const outlineItems = [...outline.items];
      let outlineCursor = outline.nextCursor;
      let outlinePages = 1;
      let outlineBytes = Buffer.byteLength(JSON.stringify(outline));
      while (fanout && outlineCursor) {
        const page = await rpc("list_outline", { depth: 1, cursor: outlineCursor });
        assert.equal(page.error, undefined, page.message);
        outlineItems.push(...page.items);
        outlineCursor = page.nextCursor;
        outlineBytes += Buffer.byteLength(JSON.stringify(page));
        assert.ok(++outlinePages <= 5, "The fixture has five outline pages");
      }
      if (fanout) {
        assert.equal(new Set(outlineItems.map(item => item.id)).size, 50);
        const repeatedOutline = await rpc("list_outline", { depth: 1 });
        assert.ok(repeatedOutline.items.every((item: { previouslyShown?: boolean }) => item.previouslyShown));
      }

      const seen = new Set<string>();
      let reused = 0;
      let statementId: string | undefined;
      const terms = fanout ? ["orchard", "vents", "soil", "wind", "south", "bed", "orchard vents", "orchard soil", "soil moisture", "wind shield", "growing conditions"] : ["orchard"];
      for (const [index, term] of terms.entries()) {
        const limit = fanout && index % 2 === 0 ? 15 : 4;
        const hits = await rpc("search_knowledge", { query: term, limit });
        assert.equal(hits.error, undefined, `${term}: ${hits.message}`);
        assert.equal(hits.items.length, Math.min(4, limit));
        for (const hit of hits.items) {
          if (hit.previouslyShown) { assert.ok(seen.has(hit.id)); reused++; }
          seen.add(hit.id);
          statementId ??= hit.id;
        }
        if (fanout && index === 0) {
          const next = await rpc("search_knowledge", { query: term, limit, cursor: hits.nextCursor });
          assert.equal(next.error, undefined, next.message);
          assert.equal(next.items.length, 4);
          for (const hit of next.items) {
            assert.ok(!seen.has(hit.id));
            seen.add(hit.id);
          }
        }
      }
      if (fanout) {
        assert.ok(reused > 0 && seen.size > 8, `Expected distinct and overlapping hits, saw ${seen.size} distinct and ${reused} repeated`);
      }
      const statement = await rpc("read_section", { id: statementId });
      assert.equal(statement.error, undefined, statement.message);
      assert.match(statement.text, /^Orchard record /);
      assert.ok(statement.evidenceRefs.length > 0);
      assert.equal(statement.qualifiers.authority, "internal");
      assert.equal((await rpc("read_section", { id: statementId })).previouslyShown, true);
      if (revokeDuringComparison) {
        await client.$executeRaw`
          DELETE FROM public."UserLocationRole" WHERE "locationId"=${loc}
            AND "userId"=(SELECT id FROM public."User" WHERE "clerkId"=${actor} AND "authRealm"='substo')`;
        assert.equal((await rpc("propose_change", {
          requestKey: "revoked-confirm", operation: "corroborate", targetTopicId: statement.topicId,
          targetIds: [statementId], baseVersions: { [statementId!]: statement.revision }, reason: "Confirm the soil check.",
          evidenceRefs: [{ chunkId: parts[0].partId, quote: revisionText }],
        })).error, "denied_scope");
        return reply([...events, { type: "item.completed", item: { type: "agent_message", text: "Access was revoked." } },
          { type: "turn.completed" }].map(event => JSON.stringify(event)).join("\n"));
      }
      const section = await rpc("read_section", { id: related });
      if (section.error === "knowledge_context_limit") {
        assert.match(section.message, /The complete read_section needs/);
        const refused = await rpc("complete_intake", { processedPartIds: parts.map(part => part.partId),
          proposalIds: [], skipReason: "No new facts." });
        assert.equal(refused.error, "knowledge_context_limit");
      } else {
        assert.equal(section.id, related);
        assert.match(section.text, /south bed/);
        const proposalIds = [];
        const anchor = parts.find(part => part.text.includes(tryV2Revision ? revisionQuote : firstQuote));
        if (anchor && tryV2Revision) {
          assert.ok(statementId);
          const quote = revisionQuote;
          assert.ok(anchor.text.includes(quote));
          const edit = {
            requestKey: "orchard-soil-inspection", operation: "revise", targetTopicId: statement.topicId,
            targetIds: [statementId], baseVersions: { [statementId]: statement.revision },
            text: revisionText, reason: "The grower checks the soil before opening the vents.",
            evidenceRefs: [{ chunkId: anchor.partId, quote }],
            levels: { headline: "Soil check before ventilation", bullets: [
              { text: "**Soil inspection:** The grower checks the soil.", citations: [0] },
              { text: "**Vent operation:** The grower opens the vents after the check.", citations: [0] },
              { text: "**Check order:** The soil check comes first.", citations: [0] },
            ], sentenceSpans: [{ start: 0, end: revisionText.length, citations: [0] }] },
          };
          const confirm = { requestKey: "orchard-confirm", operation: "corroborate", targetTopicId: edit.targetTopicId,
            targetIds: edit.targetIds, baseVersions: edit.baseVersions, evidenceRefs: edit.evidenceRefs, reason: "Confirm the soil check." };
          const stale = await rpc("propose_change", { ...confirm, baseVersions: { [statementId]: statement.revision + 1 } });
          assert.equal(stale.error, "stale_revision");
          const misquoted = await rpc("propose_change", { ...confirm, evidenceRefs: [{ chunkId: anchor.partId, quote: quote + " Wrong." }] });
          assert.equal(misquoted.error, "invalid_evidence");
          const proposal = await rpc("propose_change", edit);
          assert.equal(proposal.error, undefined, proposal.message);
          assert.equal(typeof proposal.proposalId, "string");
          proposalIds.push(proposal.proposalId);
          const invalidReceipt = await rpc("complete_intake", { processedPartIds: [anchor.partId], proposalIds });
          assert.equal(invalidReceipt.error, "incomplete_coverage");
        } else if (anchor) {
          const root = outline.items.find((item: { id: string }) => item.id === prompt.subjectId);
          const proposal = await rpc("propose_change", {
            requestKey: "orchard-observation-topic", operation: "create_topic", targetTopicId: root.id,
            baseVersions: { [root.id]: root.version }, structure: { name: "Season observations" },
            reason: "Group the recorded growing conditions.", evidenceRefs: [{ chunkId: anchor.partId, quote: firstQuote }],
          });
          assert.equal(proposal.error, undefined, proposal.message);
          proposalIds.push(proposal.proposalId);
        }
        const decision = await rpc("complete_intake", { processedPartIds: parts.map(part => part.partId),
          proposalIds, skipReason: "The remaining observations repeat the same growing conditions." });
        assert.equal(decision.completionPending, true, decision.message ?? "The metered agent must stage completion");
        assert.ok(decision.runBudgetRemaining.contextBytes > 0, "The receipt fits the metered context");
        if (!overLimit && !tryV2Revision) completedBatches.push({ readHead: first.readHead, parts: parts.map(part => part.text),
          outlineBytes, remaining: decision.runBudgetRemaining.contextBytes, fanout });
      }
    } catch (error) {
      mcpFailure = error;
      throw error;
    } finally { lines.close(); socket.destroy(); }
    events.push({ type: "item.completed", item: { type: "agent_message", text: "Comparison finished." } },
      { type: "turn.completed", usage: { input_tokens: overLimit ? 96_000 : 18_000, output_tokens: 500 } });
    return reply(events.map(event => JSON.stringify(event)).join("\n"));
  }, () => true);
  try {
    const [vector] = await client.$queryRaw<{ extversion: string }[]>`SELECT extversion FROM pg_extension WHERE extname='vector'`;
    assert.ok(vector, "The disposable database has pgvector");
    t.diagnostic(`pgvector ${vector.extversion}`);
    await mkdir(repoPath);
    execFileSync("/usr/bin/git", ["-C", repoPath, "init", "-q"]);
    const file = join(home, ".codex/archived_sessions", "rollout-2026-12-15T07-00-00-00000000-0000-4000-8000-000000000001.jsonl");
    await mkdir(dirname(file), { recursive: true });
    const sizes = [1040, 5351, ...Array(30).fill(1390), 1464, 1500, 43_500];
    const userTurns = new Set([0, 3, 6, 9, 12, 15, 18, 21, 24, 29, 33]);
    const isUser = (index: number) => userTurns.has(index);
    const turnText = (index: number, size: number) => {
      const heading = `Orchard growing conditions, observation ${index + 1}.\n` + (index === 35 ? revisionText + "\n" : "");
      const line = '{"section":"orchard","sample":"south bed","note":"wind shield and soil moisture"}\n'
        + "The grower checks the soil before opening the vents. The wind shield stays beside the south bed through the growing season.\n";
      return heading + line.repeat(Math.ceil(size / line.length)).slice(0, size - heading.length - 1) + ".";
    };
    const texts = sizes.map((size, index) => turnText(index, size));
    assert.equal(texts.slice(0, 33).reduce((sum, text) => sum + Buffer.byteLength(text), 0), 49_555);
    assert.equal(texts.slice(0, 33).filter((_, index) => isUser(index)).length, 10);
    const row = (text: string, index: number) => ({
      type: "response_item", timestamp: new Date(Date.UTC(2026, 11, 15, 7, index)).toISOString(),
      payload: { type: "message", role: isUser(index) ? "user" : "assistant",
        phase: isUser(index) ? undefined : "final_answer", content: [{ type: isUser(index) ? "input_text" : "output_text", text }] },
    });
    const encode = (rows: object[]) => rows.map(value => JSON.stringify(value)).join("\n") + "\n";
    const source = (turnCount = texts.length) => encode([
      { type: "session_meta", payload: { cwd: repoPath } }, ...texts.slice(0, turnCount).map(row),
    ]);
    await writeFile(file, source());

    await client.$executeRaw`SELECT studio.studio_create_substo_location(${loc},'Orchard fixture',${actor})`;
    const pairCode = Array.from({ length: 8 }, () => PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)]).join("");
    const [{ device }] = await client.$queryRaw<{ device: string }[]>`
      SELECT public.test_knowledge_agent_pair(${loc},${actor},${pairCode},${tokenHash}) AS device`;
    const { topicId: subject } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
      p_location: loc, p_app: app, p_user: actor, p_request: randomUUID(), p_name: "Orchard fixture",
      p_template: "product", p_lenses: ["feature"],
    });
    await client.$executeRaw`
      INSERT INTO studio.studio_knowledge_topics(location_id,id,subject_id,parent_id,depth,payload)
      SELECT ${loc},CASE WHEN n=1 THEN ${related}::uuid ELSE gen_random_uuid() END,${subject}::uuid,${subject}::uuid,1,
        jsonb_build_object('name','Orchard growing conditions and south bed ventilation observations '||n)
      FROM generate_series(1,49) n`;
    await client.$executeRaw`
      INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,model)
      SELECT ${loc},id,'The wind shield protects south beds during growing season and keeps orchard vents clear.', '',
        'The grower checks the south bed before opening the orchard vents. The first check is a visual inspection of the soil.', ':owner-pinned'
      FROM studio.studio_knowledge_topics WHERE location_id=${loc} AND parent_id=${subject}::uuid`;
    await client.$executeRaw`
      WITH inserted AS (
        INSERT INTO studio.studio_knowledge_statements(location_id,subject_id,topic_id,status,authority,head_revision)
        SELECT ${loc},${subject}::uuid,id,'approved','internal',1
        FROM studio.studio_knowledge_topics WHERE location_id=${loc} AND parent_id=${subject}::uuid
        RETURNING id
      ), statement_text AS MATERIALIZED (
        SELECT id, gen_random_uuid() AS evidence_id,
          'Orchard record '|| row_number() OVER (ORDER BY id) ||': '||
          repeat(CASE WHEN row_number() OVER (ORDER BY id) % 2 = 0
            THEN 'The orchard vents keep soil moisture stable in the south bed. '
            ELSE 'The orchard wind shield protects the south bed through the growing conditions. ' END, 12) AS full_text
        FROM inserted
      ), revisions AS (
        INSERT INTO studio.studio_knowledge_statement_revisions(
          location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status)
        SELECT ${loc},id,1,full_text,
          studio.studio_validate_revision_reading_levels(full_text,studio.studio_knowledge_edit_levels(full_text),
            ARRAY[evidence_id],true,ARRAY[evidence_id]),'current','Synthetic comparison fixture','approved'
        FROM statement_text
        RETURNING statement_id
      )
      INSERT INTO studio.studio_knowledge_statement_evidence(
        location_id,statement_id,revision_no,evidence_id,payload,authority)
      SELECT ${loc},r.statement_id,1,s.evidence_id,jsonb_build_object('quote',s.full_text),'internal'
      FROM revisions r JOIN statement_text s ON s.id=r.statement_id`;
    await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${loc})`;
    await heartbeat({ ...report, unknownFixtureField: "discard me" });
    const [{ storedReport }] = await client.$queryRaw<{ storedReport: typeof report }[]>`
      SELECT report AS "storedReport" FROM studio.studio_devices WHERE id=${device}::uuid`;
    assert.ok(!Object.hasOwn(storedReport, "unknownFixtureField"));
    assert.ok(!Object.hasOwn(storedReport, "knowledgeLocalProjectVersion"));
    const { id: watch } = await db.call<{ id: string }>("studio_knowledge_watch_command", {
      p_location: loc, p_app: app, p_user: actor, p_request: randomUUID(), p_action: "create",
      p_input: { sourceType: "agent_conversations", subjectId: subject, authority: "internal", cadenceHours: 24,
        target: { repoPath, agents: ["codex"], backfillDays: "all" } },
    });
    const scheduledCheck = async (continuation = false) => {
      const [{ id, delayed }] = continuation
        ? await client.$queryRaw<{ id: string; delayed: boolean }[]>`
          SELECT j.id,j.run_after>clock_timestamp() AS delayed FROM studio.studio_jobs j
          JOIN studio.studio_knowledge_watches w ON w.location_id=j.location_id
            AND j.payload->>'watchId'=w.id::text AND j.payload->>'token'=w.target#>>'{_watch,token}'
          WHERE w.id=${watch}::uuid AND j.kind='studio.knowledge_watch' AND j.status='queued'`
        : await client.$queryRaw<{ id: string; delayed: boolean }[]>`
          SELECT studio.studio_queue_knowledge_watch(w) AS id,false AS delayed
          FROM studio.studio_knowledge_watches w WHERE id=${watch}::uuid`;
      if (continuation) assert.equal(delayed, true, "The preceding check queued a spaced continuation");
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

    const compareOnMac = createKnowledgeAgentHandler({
      deviceId: device, enabled: () => true, credentials, usage: async () => ({}), fetcher,
      adapter: provider => { assert.equal(provider, "codex"); return adapter; },
    });
    const runMac = (job: StudioJob) => runStudioJob(job, {
      queue: macQueue, workerId, handlers: {
        "studio.knowledge_agent": compareOnMac, "studio.knowledge_repository": collectOnMac,
      },
    });
    const checks: StudioJob[] = [];
    const start = async (continuation = false) => {
      const job = await scheduledCheck(continuation);
      checks.push(job);
      await assert.rejects(() => run(job), waiting);
      const [collection] = await claim();
      assert.equal(collection.kind, "studio.knowledge_repository");
      return { job, collection };
    };
    const finish = async (job: StudioJob, changed: boolean, more = false) => {
      assert.deepEqual(await run(job), { accepted: true, changed, ...(more ? { chained: true } : {}) });
      assert.equal(await queue.complete(job.id, hostId, {}, job.lease_token), true);
    };
    const compare = async (job: StudioJob, collection: StudioJob) => {
      await assert.rejects(() => run(job), waiting);
      const [agent] = await claim();
      assert.ok(agent);
      assert.equal(agent.kind, "studio.knowledge_agent");
      assert.equal(agent.payload.sourceKind, "watch");
      assert.equal(agent.payload.collectionId, collection.id);
      const route = agent.route as { candidates: { kind: string; deviceId: string }[] };
      assert.deepEqual(route.candidates.map(({ kind, deviceId }) => ({ kind, deviceId })), [{ kind: "device_codex", deviceId: device }]);
      const budget = agent.payload.runBudget as { unitTokens: number; unitMs: number; paidMicros: number };
      assert.equal(budget.unitTokens, 96_000);
      assert.equal(budget.unitMs, 300_000);
      assert.equal(budget.paidMicros, 0);
      if (revokeDuringComparison) await assert.rejects(() => compareOnMac(agent, { workerId, signal: new AbortController().signal }),
        { code: "knowledge_comparison_incomplete" });
      else await runMac(agent);
      if (mcpFailure) throw mcpFailure;
      return agent;
    };

    // Missing approval should propagate the typed Mac error, schedule a retry and leave the cursor alone.
    const early = await scheduledCheck();
    const requestCollection = (job: StudioJob) => db.call("studio_knowledge_watch_companion_job", {
      p_location: loc, p_watch: watch, p_token: job.payload.token, p_worker_lease: job.lease_token, p_record: null, p_url: null,
    });
    await heartbeat({ ...report, knowledgeConversationCheckouts: ["/fixture/other"] });
    await assert.rejects(() => requestCollection(early), (error: unknown) => error instanceof StudioDbError && error.code === "KW004");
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

    // Recreate the saved state after 84 returned 33 turns but failed to compare them.
    await heartbeat(report);
    const old = await start();
    const prefix = await collect(old.collection);
    const suffix = await collect({ ...old.collection, payload: { ...old.collection.payload, positions: prefix.positions } });
    const oldResult = { ...suffix, turns: [...prefix.turns, ...suffix.turns] };
    assert.deepEqual(oldResult.turns.map(turn => turn.text), texts.slice(0, 33));
    assert.equal(await command("complete", { jobId: old.collection.id, leaseToken: old.collection.lease_token, result: oldResult }), true);
    await assert.rejects(() => run(old.job), waiting);
    const [oldAgent] = await claim();
    assert.equal(oldAgent.payload.collectionId, old.collection.id);
    assert.equal(await macQueue.fail(oldAgent.id, workerId, {
      code: "knowledge_context_limit", message: "Synthetic Companion 84 context failure", retryable: false,
    }, oldAgent.lease_token), "failed");
    await assert.rejects(() => run(old.job), { code: "knowledge_context_limit" });
    assert.equal(await queue.fail(old.job.id, hostId, {
      code: "knowledge_watch_collection", message: "Synthetic Companion 84 watch failure", retryable: false,
    }, old.job.lease_token), "failed");
    assert.equal((await watchState()).state.frontier, undefined);
    assert.deepEqual((await watchState()).state.items ?? {}, {});

    const updatedReport = { ...report, version: "studio-companion-86" };
    await heartbeat(updatedReport);
    const job = await scheduledCheck();
    await assert.rejects(() => run(job), waiting);
    const collection = (await collectionRows()).at(-1)!;
    assert.equal(collection.payload.conversationAgent, true);
    assert.equal(collection.payload.repoPath, repoPath);
    assert.deepEqual(collection.payload.positions, old.collection.payload.positions);
    await heartbeat({ ...report, knowledgeAgentConversationVersion: undefined });
    assert.deepEqual(await claim(), []);
    await heartbeat(updatedReport);
    const [leased] = await claim();
    assert.equal(leased.id, collection.id);
    const result = await collect(leased);
    const conversation = result.turns[0].conversation;
    assert.equal(new Set(result.turns.map(turn => turn.conversation)).size, 1);
    assert.equal(result.more, true);
    assert.ok(result.turns.filter(turn => turn.role === "user").length > 1);
    assert.ok(result.turns.length < 33);
    assert.equal(result.turns.at(-1)?.role, "assistant");
    assert.equal(result.positions[conversation], Buffer.byteLength(source(result.turns.length)));
    const collectionLease = { jobId: leased.id, leaseToken: leased.lease_token };
    await heartbeat({ ...updatedReport, knowledgeConversationCheckouts: [] });
    assert.equal(await command("extend", { ...collectionLease, leaseSeconds: 90 }), false);
    assert.equal(await command("complete", { ...collectionLease, result }), false);
    await heartbeat(updatedReport);
    await runMac(leased);
    await heartbeat({ ...updatedReport, codex: { ready: false, authenticated: true, loginMethod: "chatgpt" } });
    await assert.rejects(() => run(job), waiting);
    assert.deepEqual(await agentRows(), [{ id: oldAgent.id, status: "failed" }]);
    await heartbeat(updatedReport);
    const first = await compare(job, leased);
    assert.deepEqual(completedBatches[0]?.readHead, { [conversation]: { from: null, through: result.positions[conversation] } });
    assert.equal((await watchState()).state.frontier, undefined);
    assert.deepEqual((await watchState()).state.items ?? {}, {});
    await finish(job, true, result.more);
    assert.deepEqual((await watchState()).state.frontier?.[0], result.positions);
    assert.equal((await watchState()).state.cursor, "more");
    assert.equal((await watchState()).last_error, null);
    assert.equal((await watchState()).state.failures, 0);

    const compared = [first.id];
    const collected = [...result.turns];
    const batchSizes = [result.turns.length];
    let last = result;
    for (let pass = 0; pass < 2; pass++) {
      const { job, collection } = await start(true);
      assert.deepEqual(collection.payload.positions, last.positions);
      const delta = await collect(collection);
      assert.equal(delta.turns[0].role, "user");
      assert.equal(delta.turns.at(-1)?.role, "assistant");
      if (pass === 1) {
        assert.deepEqual(delta.turns.map(turn => turn.text), texts.slice(33), "The large exchange runs in one unit");
      }
      await runMac(collection);
      const agent = await compare(job, collection);
      assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);
      assert.deepEqual(completedBatches.at(-1)?.readHead, { [conversation]: { from: last.positions[conversation], through: delta.positions[conversation] } });
      await finish(job, true, delta.more);
      assert.deepEqual((await watchState()).state.frontier?.[0], delta.positions);
      compared.push(agent.id);
      collected.push(...delta.turns);
      batchSizes.push(delta.turns.length);
      assert.equal(delta.positions[conversation], Buffer.byteLength(source(collected.length)));
      last = delta;
    }
    assert.deepEqual(collected.map(turn => turn.text), texts);
    assert.equal(last.more, false);
    assert.equal(completedBatches.length, 3);
    const comparedText = completedBatches.flatMap(batch => batch.parts).join("").replaceAll(/\[Codex[^\n]*\]\n/g, "").replaceAll(/\s/g, "");
    assert.equal(comparedText, texts.join("").replaceAll(/\s/g, ""));
    const denseBatches = completedBatches.filter(batch => batch.fanout);
    assert.ok(denseBatches.length >= 2, "More than one comparison exercises high read fan-out");
    assert.ok(denseBatches.every(batch => batch.outlineBytes > 3000));
    t.diagnostic(`Turns per batch: ${batchSizes.join(", ")}. Context bytes left after comparison: ${completedBatches.map(batch => batch.remaining).join(", ")}.`);
    legacyThreadPages = false;
    const savedProposals = () => client.$queryRaw<{ quote: string }[]>`
      SELECT pilot_change#>>'{input,evidenceRefs,0,quote}' AS quote
      FROM studio.studio_knowledge_updates WHERE location_id=${loc} AND subject_id=${subject}::uuid`;
    assert.deepEqual(await savedProposals(), [{ quote: firstQuote }]);
    const completed = await watchState();
    assert.equal(completed.state.cursor, "");

    const replay = await start();
    assert.deepEqual(replay.collection.payload.positions, last.positions);
    const empty = await collect(replay.collection);
    assert.deepEqual(empty.turns, []);
    assert.equal(empty.more, false);
    await runMac(replay.collection);
    await finish(replay.job, false);
    assert.deepEqual((await watchState()).state.frontier, completed.state.frontier);
    assert.equal((await watchState()).last_fingerprint, completed.last_fingerprint);
    assert.deepEqual(await claim(), []);
    assert.deepEqual(new Set((await agentRows()).map(agent => agent.id)), new Set([...compared, oldAgent.id]));
    assert.equal((await savedProposals()).length, 1);

    // Force a real broker refusal with a full related section that exceeds the remaining context.
    const appended = [2659, ...Array(21).fill(1000), 1292].map((size, index) => {
      const turn = texts.length + index;
      if (index % 3 === 0) userTurns.add(turn);
      return turnText(turn, size);
    });
    assert.equal(appended.reduce((total, turn) => total + Buffer.byteLength(turn), 0), 24_951);
    texts.push(...appended);
    await writeFile(file, source());
    await client.$executeRaw`UPDATE studio.studio_knowledge_briefs SET brief=repeat('Orchard soil. ', 7000)
      WHERE location_id=${loc} AND topic_id=${related}::uuid`;
    const contextStop = await start();
    await runMac(contextStop.collection);
    const stoppedAgent = await compare(contextStop.job, contextStop.collection);
    assert.deepEqual(await client.$queryRaw`SELECT status,last_error_code FROM studio.studio_jobs WHERE id=${stoppedAgent.id}::uuid`,
      [{ status: "failed", last_error_code: "knowledge_context_limit" }]);
    const assertStopped = async (job: StudioJob, code: string, message: RegExp) => {
      await assert.rejects(() => run(job), { code, message });
      assert.match((await watchState()).last_error ?? "", message);
      assert.equal((await watchState()).backoff, true);
      assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);
      assert.equal(await queue.fail(job.id, hostId, { code, message: "Synthetic watch failure", retryable: false }, job.lease_token), "failed");
    };
    await assertStopped(contextStop.job, "knowledge_context_limit", /ran out of context/);
    await client.$executeRaw`UPDATE studio.studio_knowledge_briefs SET brief='The south bed is checked before the vents open.'
      WHERE location_id=${loc} AND topic_id=${related}::uuid`;
    const revisionStop = await start();
    await runMac(revisionStop.collection);
    tryV2Revision = true;
    const rejectedRevision = await compare(revisionStop.job, revisionStop.collection);
    tryV2Revision = false;
    assert.equal(completionError?.code, "23503", "The live-base update trigger still requires a legacy target");
    assert.deepEqual(await client.$queryRaw`SELECT status FROM studio.studio_jobs WHERE id=${rejectedRevision.id}::uuid`, [{ status: "failed" }]);
    assert.deepEqual(await savedProposals(), [{ quote: firstQuote }]);
    await assertStopped(revisionStop.job, "knowledge_watch_collection", /stopped before finishing/);
    const tokenStop = await start();
    await runMac(tokenStop.collection);
    const callsBeforeLimit = finalizationCalls;
    overLimit = true;
    const overLimitAgent = await compare(tokenStop.job, tokenStop.collection);
    overLimit = false;
    assert.equal(finalizationCalls, callsBeforeLimit);
    assert.deepEqual(await client.$queryRaw`
      SELECT j.status,j.last_error_code,i.final_request FROM studio.studio_jobs j
      JOIN studio.studio_knowledge_agent_intakes i ON i.job_id=j.id WHERE j.id=${overLimitAgent.id}::uuid`,
      [{ status: "failed", last_error_code: "knowledge_token_limit", final_request: null }]);
    await assertStopped(tokenStop.job, "knowledge_watch_collection", /stopped before finishing/);
    const retry = await start();
    assert.deepEqual(retry.collection.payload.positions, last.positions);
    await runMac(retry.collection);
    compared.push((await compare(retry.job, retry.collection)).id);
    await finish(retry.job, true);
    last = await collect(retry.collection);
    assert.deepEqual(last.turns.map(turn => turn.text), appended);
    assert.equal(last.turns.filter(turn => turn.role === "user").length, 8);
    assert.equal(Math.max(...last.turns.map(turn => Buffer.byteLength(turn.text))), 2659);
    assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);

    // An exchange above the hard limit fails at collection with no comparison or cursor move.
    userTurns.add(texts.length);
    texts.push(turnText(texts.length, 700), turnText(texts.length + 1, 55_000));
    await writeFile(file, source());
    const oversized = await start();
    await assert.rejects(() => collect(oversized.collection), { code: "knowledge_exchange_too_large" });
    await runMac(oversized.collection);
    await assertStopped(oversized.job, "knowledge_exchange_too_large", /next whole exchange exceeds/);
    assert.equal((await agentRows()).length, compared.length + 4);
    assert.equal((await savedProposals()).length, 1);
    assert.deepEqual(await client.$queryRaw`
      SELECT count(DISTINCT source_id)::int AS sources
      FROM studio.studio_knowledge_agent_intakes WHERE location_id=${loc}`, [{ sources: compared.length + 1 }]);
    assert.deepEqual(await client.$queryRaw`SELECT count(*)::int AS paid FROM studio.studio_ai_usage WHERE location_id=${loc}`, [{ paid: 0 }]);
    assert.deepEqual(await client.$queryRaw`
      SELECT count(*)::int AS metered FROM studio.studio_knowledge_run_usage WHERE location_id=${loc}
        AND token_allowance=96000 AND input_tokens=18000 AND output_tokens=500`, [{ metered: compared.length }]);

    await client.$executeRaw`DELETE FROM studio.studio_knowledge_agent_locations WHERE location_id=${loc}`;
    const disabled = await scheduledCheck();
    await assert.rejects(() => run(disabled), /The Knowledge agent is disabled for this Location/);
    assert.equal((await collectionRows()).length, checks.length + 1);
    assert.equal(await queue.fail(disabled.id, hostId,
      { code: "knowledge_watch_collection", message: "Agent disabled", retryable: false }, disabled.lease_token), "failed");
    await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${loc})`;

    texts.splice(texts.length - 1, 1, turnText(texts.length - 1, 700));
    await writeFile(file, source());
    const revoked = await start();
    await runMac(revoked.collection);
    revokeDuringComparison = true;
    const active = await compare(revoked.job, revoked.collection);
    assert.deepEqual(await client.$queryRaw`
      SELECT status,result FROM studio.studio_jobs WHERE id=${active.id}::uuid`, [{ status: "cancelled", result: null }]);
    assert.deepEqual(await run(revoked.job), { obsolete: true });
    assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);
    assert.equal((await agentRows()).length, compared.length + 5);
  } finally {
    await client.$disconnect();
    await rm(home, { recursive: true, force: true });
  }
});
