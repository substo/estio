// Phase 1 acceptance steps 1-9 on a disposable database, through the REAL companion handler and the REAL local Codex or
// Claude CLI (subscription only, no paid API). Run it from scripts/test-studio-ai-routing.sh with STUDIO_KB_PHASE1_LIVE=1.
// Texts come from lib/studio/knowledge-eval/phase1-eval.fixture.json. Nothing here edits a fixture expectation.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { createKnowledgeAgentHandler } from "../../lib/studio/companion/knowledge-agent";
import { createDeviceStudioQueue } from "../../lib/studio/companion/http-queue";
import { probeKnowledgeCli } from "../../lib/studio/companion/knowledge-cli-admission";
import { createLocalTextAdapter, type LocalProvider } from "../../lib/studio/companion/providers";
import { runNativeProcess } from "../../lib/studio/companion/process";
import { createStudioDb } from "../../lib/studio/db";
import { readDeviceCommand, type DeviceOperation } from "../../lib/studio/devices-policy";
import { executeKnowledgeAgentTool } from "../../lib/studio/knowledge-agent/device";

const url = process.env.STUDIO_TEST_DATABASE_URL;
if (!url || !/^postgresql:\/\/studio_test@localhost:(55439|55447)\//.test(url)) throw new Error("Run only against the disposable routing database.");
const provider = (process.env.STUDIO_KB_AGENT_PROVIDER ?? "claude") as LocalProvider;
if (provider !== "codex" && provider !== "claude") throw new Error("Choose codex or claude.");

type Fixture = { base: { text: string }; cases: Array<{ id: string; text: string }>; };
const fixture = JSON.parse(readFileSync("lib/studio/knowledge-eval/phase1-eval.fixture.json", "utf8")) as Fixture;
const text = (id: string) => fixture.cases.find(c => c.id === id)!.text;
const BASE = fixture.base.text, SAME = text("same"), PARAPHRASE = text("paraphrase"), PLUS_TWO = text("plus_two"), CORRECTION = text("correction"), CONFLICT = text("conflict");
const ASK_FIRST = "Subtitles are written by a Whisper speech model that runs on the customer's own Mac.";

const client = new PrismaClient({ datasourceUrl: url });
const db = createStudioDb(client);
const verified = new Map<LocalProvider, string>();
// The CLI is admitted only after the synthetic contract probe passes in this run (a real CLI turn, subscription only).
const admitted = (p: LocalProvider, version?: string) => Boolean(version && verified.get(p) === version);
// Keep a compact trace of each Claude run (tool names, harness errors, the result), to explain a failed section.
const traces: unknown[] = [];
const traceRun: typeof runNativeProcess = async request => {
  try {
    const value = await runNativeProcess(request);
    if (provider === "claude" && request.args.includes("-p")) {
      try {
        const events = value.stdout.trim().split("\n").map(line => JSON.parse(line));
        const result = events.findLast((e: { type: string }) => e.type === "result");
        const used = events.filter((e: { type: string }) => e.type === "assistant")
          .flatMap((e: { message?: { content?: Array<{ type: string; name?: string }> } }) => (e.message?.content ?? []).filter(c => c.type === "tool_use").map(c => String(c.name).replace("mcp__knowledge__", "")));
        const toolErrors = events.filter((e: { type: string }) => e.type === "user")
          .flatMap((e: { message?: { content?: Array<{ type: string; is_error?: boolean; content?: unknown }> } }) => (e.message?.content ?? []).filter(c => c.type === "tool_result" && c.is_error).map(c => JSON.stringify(c.content).slice(0, 160)));
        traces.push({ subtype: result?.subtype, turns: result?.num_turns, isError: result?.is_error, used: used.length, last: used.slice(-4), toolErrors: toolErrors.slice(0, 3) });
      } catch { traces.push({ unparsed: true }); }
    }
    return value;
  } catch (error) { traces.push({ processError: String(error).slice(0, 200) }); throw error; }
};
const baseAdapter = createLocalTextAdapter(provider, provider === "claude" ? traceRun : undefined, v => admitted(provider, v));
// Show the agent's final word for every run, so a failed section can be read.
const finals: string[] = [];
const adapter: typeof baseAdapter = { ...baseAdapter, generate: request => baseAdapter.generate({ ...request,
  validate: value => { finals.push(String(value).slice(0, 300)); return request.validate(value); } }) };

const checks: Array<{ step: string; check: string; ok: boolean; detail?: unknown }> = [];
let step = "setup";
const lastCalls: Array<{ tool: string; error?: string; message?: string; operation?: string; claims?: number }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => { checks.push({ step, check: name, ok, ...(ok ? {} : { detail }) }); };

const token = "studio_device_" + randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token).digest("hex");
const actor = "acc-owner-" + provider;
const location = "kb-acc-" + provider + "-" + randomBytes(3).toString("hex");
const code = provider === "claude" ? "KBCAADAB" : "KBCDXQZA";

type Row = Record<string, unknown>;
const one = async <T = Row>(query: Prisma.Sql) => (await client.$queryRaw<T[]>(query))[0];
const q = <T = Row>(query: Prisma.Sql) => client.$queryRaw<T[]>(query);

async function main() {
  // A fresh Location whose owner has no decision-maker designation: the owner is a decision-maker by default.
  await client.$executeRaw`SELECT studio.studio_create_substo_location(${location},'Acceptance Location',${actor})`;
  const [{ subject }] = await q<{ subject: string }>(Prisma.sql`SELECT (studio.studio_create_knowledge_subject(${location},'substo',${actor},gen_random_uuid(),'Estio test','blank','{}')->>'topicId') AS subject`);
  const [{ device }] = await q<{ device: string }>(Prisma.sql`SELECT public.test_knowledge_agent_pair(${location},${actor},${code},${tokenHash}) AS device`);
  const report = { knowledgeAgentVersion: 1, knowledgeAgentProviders: [provider], deviceAiRouteVersion: 1, studioAgentVersion: 4, knowledgeChatVersion: 1,
    knowledgeOwnerVersion: 1, knowledgeCodeVersion: 1, knowledgeDiscoveryVersion: 1, knowledgeConversationLearningVersion: 1,
    knowledgeAgentPasteVersion: 2, knowledgeAgentSetupOutlineVersion: 1, handlers: ["studio.text_run", "studio.knowledge_agent"],
    capacity: { [provider]: true }, [provider]: { ready: true, authenticated: true, loginMethod: provider === "claude" ? "claudeai" : "chatgpt" } };
  await client.$executeRaw`UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=${JSON.stringify(report)}::jsonb WHERE id=${device}::uuid`;
  await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${location}) ON CONFLICT DO NOTHING`;
  await client.$executeRaw`INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload)
    VALUES('LOCATION',${location},'location.ai',${JSON.stringify({ aiRouting: { chain: [{ kind: "device_" + provider }] } })}::jsonb)`;
  const [{ gate }] = await q<{ gate: boolean }>(Prisma.sql`SELECT studio.studio_knowledge_v2_reader_enabled() AS gate`);
  assert.equal(gate, true, "The v2 gate must be on.");
  check("owner is a decision-maker with no designation", (await one<{ ok: boolean }>(Prisma.sql`SELECT studio.studio_knowledge_is_decision_maker(${location},'substo',${actor}) AS ok`)).ok
    && (await one<{ n: number }>(Prisma.sql`SELECT count(*)::int AS n FROM studio.studio_knowledge_decision_makers WHERE location_id=${location}`)).n === 0);

  const workerId = "kb-acc-" + provider;
  const calls: typeof lastCalls = lastCalls;
  const rawFetcher: typeof fetch = async (input, init) => {
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${token}`);
    const operation = new URL(String(input)).pathname.split("/").at(-1) as DeviceOperation;
    const body = readDeviceCommand(operation, JSON.parse(String(init?.body)));
    const data = operation === "knowledge_agent_tool" ? await executeKnowledgeAgentTool(db, tokenHash, "substo", null, body)
      : await db.call("studio_priority_device_command", { p_token_hash: tokenHash, p_app: "substo", p_operation: operation, p_body: body, p_estio_authorized_by: null, p_observed: null });
    if (operation === "knowledge_agent_tool") {
      const error = (data as { error?: string })?.error;
      const input = body.input as Record<string, unknown>;
      calls.push({ tool: String(body.tool), ...(typeof input.operation === "string" ? { operation: input.operation } : {}),
        ...(Array.isArray(input.independentClaims) ? { claims: input.independentClaims.length } : {}), ...(error ? { error, message: String((data as { message?: string }).message ?? "").slice(0, 160) } : {}) });
    }
    return Response.json({ ok: true, data });
  };
  const credentials = { origin: "https://substo.com", token };
  const queue = createDeviceStudioQueue(credentials, { knowledgeAgentReady: () => true, fetcher: rawFetcher });
  const handler = createKnowledgeAgentHandler({ credentials, deviceId: device, enabled: () => true,
    adapter: () => adapter, usage: async () => ({}), fetcher: rawFetcher, repositories: async () => [] });

  const { version, ready } = await adapter.readiness();
  assert.ok(ready && version, `${provider} CLI is not ready`);
  if (!admitted(provider, version)) { await probeKnowledgeCli(provider, version, AbortSignal.timeout(120_000)); verified.set(provider, version); }

  const runClaimed = async (expectJob?: string) => {
    await client.$executeRaw`UPDATE studio.studio_devices SET seen_at=clock_timestamp() WHERE id=${device}::uuid`;
    const [job] = await queue.claim(workerId, 1, 120);
    assert.ok(job, "no job was claimed");
    if (expectJob) assert.equal(job.id, expectJob);
    const started = Date.now();
    const controller = new AbortController();
    const timer = setInterval(() => { void queue.extend(job.id, workerId, 120, job.lease_token).catch(() => controller.abort()); }, 30_000);
    try {
      const result = await handler(job, { workerId, signal: controller.signal });
      assert.equal(await queue.complete(job.id, workerId, result, job.lease_token), true);
      return { jobId: job.id as string, wallMs: Date.now() - started };
    } finally { clearInterval(timer); }
  };
  const paste = async (body: string) => {
    calls.length = 0;
    const submission = randomUUID();
    const bytes = "\\x" + Buffer.from(body, "utf8").toString("hex");
    await client.$executeRaw`SELECT studio.studio_queue_knowledge_intake(${location},'substo',${actor},${subject}::uuid,NULL,${submission}::uuid,${bytes}::bytea,${body})`;
    const run = await runClaimed();
    const [{ version_id }] = await q<{ version_id: string }>(Prisma.sql`SELECT version_id FROM studio.studio_knowledge_paste_runs WHERE location_id=${location} AND submission_id=${submission}::uuid`);
    return { ...run, version: version_id, calls: [...calls] };
  };
  const heads = () => q<{ id: string; head_revision: number; full_text: string }>(Prisma.sql`
    SELECT s.id::text AS id, s.head_revision::int AS head_revision, r.full_text FROM studio.studio_knowledge_statements s
    JOIN studio.studio_knowledge_statement_revisions r ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,s.head_revision)
    WHERE s.location_id=${location} AND s.subject_id=${subject}::uuid AND s.status='approved' AND s.superseded_by IS NULL ORDER BY s.id`);
  const changes = (jobVersion: string) => q<{ kind: string; status: string; conflict: boolean; reason: string | null; receipt: string }>(Prisma.sql`
    SELECT kind, status, conflict, result->>'reason' AS reason, idempotency_key AS receipt FROM studio.studio_knowledge_changes
    WHERE location_id=${location} AND paste_version_id=${jobVersion}::uuid ORDER BY created_at, id`);
  const tally = (rows: Array<{ kind: string; status: string }>) => rows.reduce((acc, r) => { const k = `${r.kind}:${r.status}`; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {} as Record<string, number>);
  const notices = async (jobId: string) => (await one<{ n: number }>(Prisma.sql`SELECT count(*)::int AS n FROM studio.studio_knowledge_change_notices WHERE location_id=${location} AND job_id=${jobId}::uuid`)).n;
  const mention = (rows: Array<{ full_text: string }>, pattern: RegExp) => rows.filter(r => pattern.test(r.full_text));
  const out = (label: string, value: unknown) => console.log(JSON.stringify({ provider, step, label, ...(value as object) }));

  // 1. Set up the subject with Ask AI.
  step = "1 setup";
  await client.$executeRaw`SELECT studio.studio_start_knowledge_setup(${location},'substo',${actor},gen_random_uuid(),${subject}::uuid,'Describe how Estio and Substo work, so the team and assistants can answer questions about them.')`;
  const setupRun = await runClaimed();
  const [proposal] = await q<{ id: string }>(Prisma.sql`SELECT id::text AS id FROM studio.studio_knowledge_setup_proposals WHERE location_id=${location} AND subject_id=${subject}::uuid AND status='proposed' ORDER BY created_at DESC LIMIT 1`);
  check("setup proposal saved", Boolean(proposal));
  if (proposal) await client.$executeRaw`SELECT studio.studio_decide_knowledge_setup(${location},'substo',${actor},gen_random_uuid(),${subject}::uuid,${proposal.id}::uuid,'keep')`;
  const topicCount = (await one<{ n: number }>(Prisma.sql`SELECT count(*)::int AS n FROM studio.studio_knowledge_topics WHERE location_id=${location} AND subject_id=${subject}::uuid AND id<>${subject}::uuid`)).n;
  check("outline applied with topics", topicCount >= 1, topicCount);
  check("no statements after setup", (await heads()).length === 0);
  out("setup", { topicCount, wallMs: setupRun.wallMs });

  // 2. Base paste: ten independent facts, ten Statements.
  step = "2 base";
  const base = await paste(BASE);
  let rows = await heads();
  out("base", { statements: rows.length, texts: rows.map(r => r.full_text), changes: tally(await changes(base.version)), calls: base.calls.map(c => c.tool + (c.operation ? ":" + c.operation : "") + (c.error ? "!" + c.error.slice(0, 40) : "")), wallMs: base.wallMs });
  // The fixture lists ten facts. The agent decides how many Statements a text holds (tracker decision 2026-12-13), so the
  // count after the base paste is the reference for every later step. It must stay close to the fixture and never merge facts.
  const N = rows.length;
  check("10 Statements (fixture) - at most 2 more when the agent splits a fact further", N >= 10 && N <= 12, N);
  check("one notice queued", (await notices(base.jobId)) === 1);
  const afterBase = new Map(rows.map(r => [r.id, `${r.head_revision}|${r.full_text}`]));
  const evidenceRows = (await one<{ n: number }>(Prisma.sql`SELECT count(*)::int AS n FROM studio.studio_knowledge_statement_evidence e JOIN studio.studio_knowledge_quote_anchors a USING (location_id,statement_id,revision_no,evidence_id) WHERE e.location_id=${location}`)).n;
  check("every saved quote is anchored", evidenceRows >= 10, evidenceRows);

  // 3. Identical paste: Skip, nothing changes.
  step = "3 identical";
  const same = await paste(SAME);
  rows = await heads();
  const sameChanges = await changes(same.version);
  out("identical", { statements: rows.length, changes: tally(sameChanges), calls: same.calls.map(c => c.tool + (c.operation ? ":" + c.operation : "")), wallMs: same.wallMs });
  check("still N and no change", rows.length === N && sameChanges.length === 0 && rows.every(r => afterBase.get(r.id) === `${r.head_revision}|${r.full_text}`), tally(sameChanges));
  check("no notice", (await notices(same.jobId)) === 0);

  // 4. Paraphrase: Confirm with new evidence, wording unchanged.
  step = "4 paraphrase";
  const para = await paste(PARAPHRASE);
  rows = await heads();
  const paraChanges = await changes(para.version);
  const paraTally = tally(paraChanges);
  out("paraphrase", { statements: rows.length, added: rows.filter(r => !afterBase.has(r.id)).map(r => r.full_text), changes: paraTally, calls: para.calls.map(c => c.tool + (c.operation ? ":" + c.operation : "")), wallMs: para.wallMs });
  check("still N statements", rows.length === N, { N, now: rows.length });
  check("only Confirms", paraChanges.length > 0 && paraChanges.every(c => c.kind === "confirm" && c.status === "applied"), paraTally);
  check("wording unchanged", rows.every(r => (afterBase.get(r.id) ?? "").split("|").slice(1).join("|") === r.full_text), rows.filter(r => !afterBase.has(r.id)).map(r => r.full_text));
  const confirmedEvidence = (await one<{ n: number }>(Prisma.sql`SELECT count(DISTINCT statement_id)::int AS n FROM studio.studio_knowledge_statement_evidence e WHERE e.location_id=${location} AND e.captured_at IS NOT NULL AND e.payload->>'sourceRevisionId'=${para.version}`)).n;
  check("Confirms carry new paste evidence", confirmedEvidence >= 5, confirmedEvidence);

  // 5. Two new facts: exactly two new Statements.
  step = "5 two new facts";
  const plus = await paste(PLUS_TWO);
  const headsBefore5 = new Map(rows.map(r => [r.id, r.full_text]));
  rows = await heads();
  const plusChanges = await changes(plus.version);
  out("plus_two", { statements: rows.length, changes: tally(plusChanges), added: rows.filter(r => !headsBefore5.has(r.id)).map(r => r.full_text), calls: plus.calls.map(c => c.tool + (c.operation ? ":" + c.operation : "")), wallMs: plus.wallMs });
  check("N + 2 Statements", rows.length === N + 2, { N, now: rows.length });
  check("the old Statements keep their wording", [...headsBefore5].every(([id, t]) => rows.find(r => r.id === id)?.full_text === t));
  const added5 = rows.filter(r => !headsBefore5.has(r.id));
  check("one Statement per new fact", added5.length === 2 && mention(added5, /Qwen3-TTS/i).length === 1 && mention(added5, /Stable Audio/i).length === 1, added5.map(r => r.full_text));

  // 6. Correction (8 GB -> 16 GB): applied automatically, history kept, Undo and replay.
  step = "6 correction";
  const mem8 = mention(rows, /8 GB/);
  check("one 8 GB Statement before", mem8.length === 1, mem8.map(r => r.full_text));
  const memId = mem8[0]?.id;
  const corr = await paste(CORRECTION);
  rows = await heads();
  const corrChanges = await changes(corr.version);
  const revise = corrChanges.find(c => c.kind === "revise");
  const memNow = rows.find(r => r.id === memId);
  out("correction", { statements: rows.length, changes: tally(corrChanges), now: memNow?.full_text, calls: corr.calls.map(c => c.tool + (c.operation ? ":" + c.operation : "")), wallMs: corr.wallMs });
  const headBefore = Number(mem8[0]?.head_revision ?? 0);
  check("16 GB applied automatically", Boolean(revise && revise.status === "applied" && !revise.conflict) && /16 GB/.test(memNow?.full_text ?? "") && (memNow?.head_revision ?? 0) === headBefore + 1, { revise, memNow, headBefore });
  check("still N + 2", rows.length === N + 2, { N, now: rows.length });
  const history = await q<{ revision_no: number; full_text: string }>(Prisma.sql`SELECT revision_no::int, full_text FROM studio.studio_knowledge_statement_revisions WHERE location_id=${location} AND statement_id=${memId}::uuid ORDER BY revision_no`);
  check("history keeps the 8 GB wording", history.length === headBefore + 1 && history.slice(0, -1).every(h => /8 GB/.test(h.full_text)) && /16 GB/.test(history.at(-1)?.full_text ?? ""), history);
  if (revise) {
    const undo = await one<{ r: { outcome?: string } }>(Prisma.sql`SELECT studio.studio_undo_knowledge_update(${location},'substo',${actor},gen_random_uuid(),${revise.receipt}::uuid) AS r`);
    rows = await heads();
    check("Undo returns 8 GB", undo.r.outcome === "undone" && /8 GB/.test(rows.find(r => r.id === memId)?.full_text ?? ""), { undo: undo.r, text: rows.find(r => r.id === memId)?.full_text });
  }
  const beforeReplay = new Set((await heads()).map(r => r.id));
  const replay = await paste(CORRECTION);
  rows = await heads();
  const replayChanges = await changes(replay.version);
  out("correction replay", { statements: rows.length, added: rows.filter(r => !beforeReplay.has(r.id)).map(r => r.full_text), changes: tally(replayChanges), now: rows.find(r => r.id === memId)?.full_text, calls: replay.calls.map(c => c.tool + (c.operation ? ":" + c.operation : "")), wallMs: replay.wallMs });
  check("replay brings 16 GB back", /16 GB/.test(rows.find(r => r.id === memId)?.full_text ?? "") && rows.length === N + 2, rows.find(r => r.id === memId)?.full_text);

  // 7. Lower-authority contradiction: Review, current Statement unchanged, unrelated fact added.
  step = "7 conflict";
  const paidBefore = mention(rows, /paid hosted API/i);
  const beforeConflict = new Map(rows.map(r => [r.id, `${r.head_revision}|${r.full_text}`]));
  const conf = await paste(CONFLICT);
  rows = await heads();
  const confChanges = await changes(conf.version);
  const pending = confChanges.filter(c => c.status === "pending");
  out("conflict", { statements: rows.length, changes: tally(confChanges), pendingReasons: pending.map(c => c.reason), calls: conf.calls.map(c => c.tool + (c.operation ? ":" + c.operation : "")), wallMs: conf.wallMs });
  check("one pending conflict", pending.length === 1 && pending[0].reason === "conflict" && pending[0].kind === "revise", tally(confChanges));
  check("current paid-API Statement unchanged", paidBefore.length >= 1 && paidBefore.every(p => beforeConflict.get(p.id) === `${rows.find(r => r.id === p.id)?.head_revision}|${rows.find(r => r.id === p.id)?.full_text}`));
  const newInConflict = rows.filter(r => !beforeConflict.has(r.id));
  check("unrelated fact added: N + 3", rows.length === N + 3 && newInConflict.length === 1 && /revision|undo|earlier/i.test(newInConflict[0].full_text), newInConflict.map(r => r.full_text));

  // 8. Skip on the conflict: the owner decides without any designation.
  step = "8 skip";
  if (pending[0]) {
    const skip = await one<{ r: { outcome?: string } }>(Prisma.sql`SELECT studio.studio_dismiss_knowledge_update(${location},'substo',${actor},gen_random_uuid(),${pending[0].receipt}::uuid) AS r`);
    rows = await heads();
    check("owner Skip succeeds", skip.r.outcome === "dismissed", skip.r);
    check("paid-API Statement stays", paidBefore.every(p => beforeConflict.get(p.id) === `${rows.find(r => r.id === p.id)?.head_revision}|${rows.find(r => r.id === p.id)?.full_text}`) && rows.length === N + 3);
  } else check("owner Skip succeeds", false, "no pending conflict to skip");

  // 9. Ask first: the change waits.
  step = "9 ask first";
  await client.$executeRaw`SELECT studio.studio_set_knowledge_learning_mode(${location},'substo',${actor},${subject}::uuid,NULL,'ask')`;
  const ask = await paste(ASK_FIRST);
  const afterAsk = await heads();
  const askChanges = await changes(ask.version);
  out("ask first", { statements: afterAsk.length, changes: tally(askChanges), reasons: askChanges.map(c => c.reason), wallMs: ask.wallMs });
  check("Ask first waits in Review", afterAsk.length === N + 3 && askChanges.some(c => c.status === "pending" && c.reason === "ask_first") && !askChanges.some(c => c.status === "applied"), tally(askChanges));

  const failed = checks.filter(c => !c.ok);
  console.log(JSON.stringify({ provider, summary: { checks: checks.length, failed: failed.length }, failed }));
  console.log(JSON.stringify({ provider, results: checks.map(c => `${c.ok ? "PASS" : "FAIL"} ${c.step}: ${c.check}`) }));
  if (failed.length) process.exitCode = 1;
}

void main().catch(error => { console.log(JSON.stringify({ provider, step, fatal: error instanceof Error ? error.stack?.slice(0, 600) : String(error), calls: lastCalls.map(c => c.tool + (c.operation ? ":" + c.operation : "") + (c.error ? "!" + c.error + ":" + c.message : "")), finals, traces: traces.slice(-2), checks: checks.filter(c => !c.ok) })); process.exitCode = 1; }).finally(() => client.$disconnect());
