import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { appendFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { knowledgeAgentCompletion, knowledgeAgentVersion } from "../knowledge-agent/tools";
import type { ProjectSourcePolicy } from "../knowledge-agent/project-policy";
import { createKnowledgeAgentHandler } from "./knowledge-agent";
import { collectKnowledgeConversations, indexProjectConversations, T3_LABELS } from "./knowledge-conversations";
import { KnowledgeOllama } from "./knowledge-ollama";
import { planProjectExchanges, projectExchangeCache } from "./knowledge-project-topic";
import { projectRootIdentity } from "./knowledge-read-code";
import { t3ConversationSchema } from "../../../studio/tests/knowledge-thread-fixture";

const id = "77777777-7777-4777-8777-777777777777";
const topicId = "88888888-8888-4888-8888-888888888888";
const at = (turn: number) => new Date(Date.UTC(2026, 11, 12, 0, turn)).toISOString();
const encode = (rows: object[]) => rows.map(row => JSON.stringify(row) + "\n").join("");
const message = (role: "user" | "assistant", text: string, turn: number) => ({
  type: "response_item", timestamp: at(turn), payload: { type: "message", role, phase: role === "assistant" ? "final_answer" : undefined,
    content: [{ type: role === "user" ? "input_text" : "output_text", text }] },
});
async function fixture(t: TestContext) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "estio-topic-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = join(home, "orchard");
  const sessions = join(home, ".codex/sessions");
  await Promise.all([mkdir(join(root, "app/orchard"), { recursive: true }), mkdir(join(root, "lib/drain"), { recursive: true }),
    mkdir(join(sessions, "2026/12/12"), { recursive: true })]);
  const git = (...args: string[]) => execFileSync("/usr/bin/git", ["-C", root, "-c", "user.name=Fixture",
    "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const code = join(root, "lib/drain/config.ts");
  await writeFile(join(root, "app/orchard/page.ts"), 'import { limit } from "@/lib/drain/config";\nexport const orchardLimit = limit;\n');
  await writeFile(code, "export const limit = 12;\n");
  git("init", "-b", "main");
  git("add", ".");
  git("commit", "-m", "Set orchard limit");
  const policy: ProjectSourcePolicy = { root, ref: "refs/heads/main", include: [], exclude: ["internal"],
    providers: ["codex"], conversationRoots: [sessions], conversationProviders: ["codex"], localOnly: false, preferences: "Keep rationale attributed." };
  const path = join(sessions, "2026/12/12", id + ".jsonl");
  const header = { type: "session_meta", payload: { cwd: root, git: { branch: "main" } } };
  return { home, root, sessions, path, header, policy, git, code };
}

test("complete local selection recovers the middle and ninth turn, keeps the negative control local and resumes safely", async t => {
  const f = await fixture(t);
  const marker = "Orchard draining";
  const filler = "A quiet unrelated sentence. ".repeat(120);
  const middle = `${filler} 🔧 password=fictional-redaction-marker ${marker} ${filler}`;
  const ninth = Array.from({ length: 8 }, (_, i) => message(i === 0 ? "user" : "assistant", "Discuss the weather.", i + 2));
  await writeFile(f.path, encode([f.header, message("user", middle, 0), message("assistant", "I recorded the participant's reason.", 1),
    ...ninth, message("assistant", `Discuss ${marker}.`, 10),
    message("user", "Negative control about another subject.", 11), message("assistant", "No connection to this topic.", 12)]));
  const negativePath = join(f.sessions, topicId + ".jsonl");
  await writeFile(negativePath, encode([{ ...f.header, payload: { ...f.header.payload, git: { branch: "other" } } },
    message("user", marker, 1), message("assistant", "Wrong branch.", 2)]));
  await symlink(f.path, join(f.sessions, "99999999-9999-4999-8999-999999999999.jsonl"));
  const signal = new AbortController().signal;
  let authorized = true;
  const check = async () => { assert.ok(authorized, "fixture revocation"); };
  const plan = async (saved: unknown = {}) => {
    const index = await indexProjectConversations(f.policy, check, signal, f.home);
    assert.equal(index.entries.length, 1);
    return planProjectExchanges({ entries: index.entries, policy: f.policy, name: marker, terms: [marker], saved, check, signal });
  };
  const first = await plan();
  const firstPage = first.read(0);
  assert.ok("conversation" in firstPage);
  const [quoted] = firstPage.turns;
  assert.ok(quoted.text.includes(marker));
  assert.doesNotMatch(quoted.text, /fictional-redaction-marker/);
  const start = [...middle.slice(0, middle.indexOf(marker))].length;
  assert.deepEqual(first.anchor({ turnId: quoted.id, quote: marker, start, end: start + marker.length }),
    { conversation: firstPage.conversation, at: at(0), role: "user", agent: "codex" });
  assert.equal(first.anchor({ turnId: quoted.id, quote: marker, start: start + 1, end: start + marker.length + 1 }), null);
  assert.equal(first.more, true);
  const firstPosition = first.checkpoint();
  const retry = await plan();
  assert.equal(retry.read(0).turns![0].id, quoted.id);
  const second = await plan(firstPosition);
  assert.equal(second.read(0).turns!.length, 9);
  assert.match(second.read(0).turns!.at(-1)!.text, /Orchard draining/);
  const secondPosition = second.checkpoint();
  assert.equal((await plan(secondPosition)).hasWork, false);
  await appendFile(f.path, encode([message("user", "Orchard draining now has another proposal.", 13)]));
  assert.equal((await plan(secondPosition)).hasWork, false, "wait for the complete exchange");
  await appendFile(f.path, encode([message("assistant", "I can describe the proposal.", 14)]));
  assert.equal((await plan(secondPosition)).read(0).turns!.length, 2);
  const contents = encode([f.header, message("user", "Orchard draining rationale revised.", 0), message("assistant", "Updated record.", 1)]);
  await writeFile(f.path, contents);
  assert.equal((await plan(secondPosition)).read(0).turns![0].text, "Orchard draining rationale revised.");
  authorized = false;
  await assert.rejects(plan(secondPosition), /fixture revocation/);

  const legacy = await collectKnowledgeConversations({ repoPath: f.root, agents: ["codex"], since: at(0), projectLoop: true,
    conversationAgent: true, learning: { kind: "topic", topicId, terms: [marker], selectionVersion: 2 } }, { home: f.home, signal });
  assert.ok(legacy.turns.some(turn => turn.text === "Orchard draining rationale revised."));
  await writeFile(f.path, encode([f.header, message("user",
    '[T3 Code: the agent in T3 thread "fixture" sent this message, not the user.]\nOrchard draining agent report.', 0),
    message("assistant", "Agent reply.", 1)]));
  authorized = true;
  const delegated = await plan();
  assert.ok(delegated.read(0).turns!.every(turn => turn.role === "assistant"));
});

test("a run batches several conversations, resumes exact turns, and rechecks misses when terms change under the same name", async t => {
  const f = await fixture(t);
  const marker = "Water supply";
  const lateTerm = "Orchard drainage limit";
  for (let thread = 0; thread < 3; thread++) {
    const file = thread === 0 ? f.path : join(f.sessions, thread === 1 ? topicId + ".jsonl" : "99999999-9999-4999-8999-999999999999.jsonl");
    const rows = Array.from({ length: 3 }, (_, exchange) => [
      message("user", `${marker} planning for station ${thread} exchange ${exchange} 🔧`, thread * 10 + exchange * 2),
      message("assistant", `Confirmed station ${thread} exchange ${exchange}.`, thread * 10 + exchange * 2 + 1),
    ]).flat();
    await writeFile(file, encode([f.header, ...rows, message("user", lateTerm, 40), message("assistant", "The earlier dry run was useful.", 41)]));
  }
  const signal = new AbortController().signal;
  const check = async () => {};
  const index = await indexProjectConversations(f.policy, check, signal, f.home);
  assert.equal(index.entries.length, 3);
  const cache = projectExchangeCache();
  const plan = (saved: unknown = {}, terms = [marker]) => planProjectExchanges({
    entries: index.entries, policy: f.policy, name: marker, terms, saved, check, signal, cache, batchBytes: 3600,
  });
  const consume = (unit: Awaited<ReturnType<typeof plan>>) => {
    const anchors: Array<{ conversation: string; turnId: string; quote: string }> = [];
    for (let offset: number | null = 0; offset !== null;) {
      const page = unit.read(offset);
      if (!("conversation" in page)) break;
      for (const turn of page.turns) {
        if (turn.role === "user") anchors.push({ conversation: page.conversation, turnId: turn.id, quote: turn.text });
      }
      offset = page.nextOffset ?? null;
    }
    for (const { conversation, turnId, quote } of anchors) {
      assert.equal(unit.anchor({ turnId, quote, start: 0, end: [...quote].length })?.conversation, conversation);
    }
    return anchors;
  };

  const first = await plan();
  const initial = consume(first);
  assert.ok(initial.length > 3 && first.more);
  assert.ok(new Set(initial.map(ref => ref.conversation)).size > 1);
  assert.deepEqual(consume(await plan()), initial, "a lost reply before acknowledgment reuses the same exact turns");
  let saved = first.checkpoint();
  const refs = [...initial];
  while (saved.exchangesPending) {
    const pass = await plan(saved);
    refs.push(...consume(pass));
    saved = pass.checkpoint();
  }
  assert.equal(refs.length, 9);
  assert.equal(new Set(refs.map(ref => ref.turnId)).size, 9);
  assert.equal(new Set(refs.map(ref => ref.conversation)).size, 3);
  assert.equal((await plan(saved)).hasWork, false);

  let changed = await plan(saved, [marker, lateTerm]);
  assert.notEqual(changed.count, 0, "the old index cannot hide new terms");
  const newlyRelevant = [];
  for (let pass = 0; pass < 4; pass++) {
    newlyRelevant.push(...consume(changed).filter(ref => ref.quote === lateTerm));
    saved = changed.checkpoint();
    if (!saved.exchangesPending) break;
    changed = await plan(saved, [marker, lateTerm]);
  }
  assert.equal(newlyRelevant.length, 3);
  assert.equal((await plan(saved, [marker, lateTerm])).hasWork, false);
});

test("a T3 exchange crosses the SQLite page boundary and attributes a delegated report to the agent", async t => {
  const f = await fixture(t);
  const storage = join(f.home, ".t3/userdata");
  const db = join(storage, "statev2.sqlite");
  await mkdir(storage, { recursive: true });
  const sql = (input: string) => execFileSync("/usr/bin/sqlite3", [db, input], { stdio: "ignore" });
  sql(`${t3ConversationSchema}
    INSERT INTO projection_projects(project_id,title,workspace_root,created_at,updated_at)
      VALUES('project','Orchard','${f.root}','${at(0)}','${at(80)}');
    INSERT INTO orchestration_v2_projection_threads (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES('thread','project','Project thread','codex','default','default','${at(0)}','${at(80)}',
        json_object('worktreePath','${f.root}','branch','main','parentThreadId','parent'));
    INSERT INTO orchestration_v2_projection_messages (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES('brief','thread',NULL,'user',0,'${at(0)}','${at(0)}',json_object('text','A task brief','createdBy','agent'));
    ${Array.from({ length: 65 }, (_, i) => `INSERT INTO orchestration_v2_projection_runs (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
       VALUES('run-${i}','thread',${i},'codex','completed','${at(i + 2)}','${at(i + 2)}','{}');
       INSERT INTO orchestration_v2_projection_messages (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
       VALUES('msg-${i}','thread','run-${i}','assistant',0,'${at(i + 2)}','${at(i + 2)}',json_object('text','${i === 64 ? "Orchard draining rationale" : "Other context"}'));`).join("\n")}`);
  const policy = { ...f.policy, conversationRoots: [storage], conversationProviders: ["t3"] as const };
  const scoped: ProjectSourcePolicy = { ...policy, conversationProviders: [...policy.conversationProviders] };
  const signal = new AbortController().signal;
  const check = async () => {};
  const indexed = await indexProjectConversations(scoped, check, signal, f.home);
  assert.equal(indexed.entries.length, 1);
  const result = await planProjectExchanges({ entries: indexed.entries, policy: scoped, name: "Orchard draining",
    terms: ["Orchard draining"], saved: {}, check, signal });
  const turns = [];
  for (let offset: number | null = 0; offset !== null;) {
    const page = result.read(offset);
    turns.push(...page.turns!);
    offset = page.nextOffset ?? null;
  }
  assert.equal(turns.length, 66);
  assert.ok(turns.every(turn => turn.role === "assistant" && turn.agent === "t3_code"));
  assert.match(turns[0].text, new RegExp(T3_LABELS.childBrief.replace("[", "\\[").replace("]", "\\]")));
  assert.match(turns.at(-1)!.text, /Orchard draining rationale/);
});

test("the project worker reads committed dependencies, skips no-op repeats and handles a larger complete exchange before publishing positions", async t => {
  const f = await fixture(t);
  const marker = "Orchard";
  const firstCommit = f.git("rev-parse", "HEAD");
  await writeFile(f.path, encode([f.header, message("user", "Orchard draining uses the smaller limit to leave recovery time.", 0),
    message("assistant", "I propose a thirty-entry limit next.", 1)]));
  const grant = { version: 1, id, locationId: "fixture", app: "substo", subjectId: id, requester: "owner", deviceId: id,
    rootId: (await projectRootIdentity(f.root))!, registration: id, policy: f.policy };
  let saved: Record<string, unknown> = { savedAreas: {} };
  let staged: Record<string, unknown> | undefined;
  let progress: Record<string, unknown> = {};
  let dispatched = 0;
  let capacity = 64_000;
  let allow = true;
  let providerFailure = false;
  const handler = createKnowledgeAgentHandler({
    deviceId: id, credentials: { origin: "http://localhost", token: `studio_device_${"a".repeat(43)}` }, enabled: () => true,
    repositories: async () => [f.root], conversationHome: f.home, usage: async () => ({ codex: { remaining: 80, windows: [], at: new Date().toISOString() } }),
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      let data: Record<string, unknown>;
      if (body.tool === "project_access") data = allow ? { grant, commit: body.input.commit } : {};
      else if (body.tool === "read_project_map") data = saved;
      else if (body.tool === "search_knowledge") data = { items: [{ id, text: "Earlier approved orchard evidence." }] };
      else if (body.tool === "read_source_chunk") data = { partId: id };
      else if (body.tool === "save_project_progress") {
        progress = { ...progress, ...Object.fromEntries(Object.entries(body.input.areas).map(([area, fingerprint]) =>
          [area, { fingerprint, commit: body.input.commit }])) };
        data = { staged: 1 };
      } else if (body.tool === "propose_change") {
        assert.ok(body.input.evidenceRefs.every((ref: object) => !("text" in ref)));
        assert.ok(!String(init?.body).includes(f.home));
        if (body.input.projectClaim === "rationale") {
          assert.deepEqual(body.projectTurns, [{ conversation: body.projectTurns[0].conversation, at: at(0), role: "user", agent: "codex" }]);
          assert.equal(body.projectTurns[0].conversation.length, 32);
        } else assert.match(body.projectBlobs[0], /^[a-f0-9]{40}$/);
        data = { proposalId: id };
      } else if (body.tool === "project_topic_checkpoint") {
        staged = body.input;
        data = { ready: true };
      } else {
        assert.equal(body.tool, "complete_intake");
        data = { completeRequested: true };
      }
      return Response.json({ ok: true, data });
    },
    adapter: () => ({
      provider: "codex",
      knowledgeContextBytes: () => capacity,
      readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
      generate: async request => {
        dispatched++;
        assert.ok(request.knowledgeAgent?.tools.includes("read_project_exchange"));
        assert.match(request.knowledgeAgent?.skill ?? "", /cannot make an owner decision/);
        assert.doesNotMatch(request.prompt, /\/private\/tmp/);
        const socket = createConnection(request.knowledgeAgent!.args.at(-1)!);
        const lines = createInterface({ input: socket, crlfDelay: Infinity });
        try {
          const iterator = lines[Symbol.asyncIterator]();
          const call = async (name: string, args: object = {}) => {
            socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) + "\n");
            const { value } = await iterator.next();
            return JSON.parse(JSON.parse(String(value)).result.content[0].text);
          };
          const map = await call("read_project_map");
          const area = map.areas.find((item: { area: string }) => item.area === "app/orchard");
          assert.equal(area.topicCandidate, true);
          const source = await call("read_code", { path: "app/orchard/page.ts" });
          assert.deepEqual(source.imports, ["lib/drain/config.ts"]);
          const dependency = await call("read_code", { path: source.imports[0] });
          const limit = dispatched === 1 ? 12 : 16;
          assert.equal(dependency.text, `1: export const limit = ${limit};\n2: `);
          assert.ok((await call("read_project_details", { kind: "commits" })).commits.length);
          assert.equal((await call("search_knowledge", { query: "orchard capacity" })).items.length, 1);
          assert.equal((await call("complete_intake", { processedPartIds: [id], proposalIds: [], skipReason: "Fixture." })).error, "incomplete_coverage");
          assert.equal((await call("read_project_exchange", { offset: 1 })).error, "invalid_input");
          const turns: Array<{ id: string; text: string; role: string }> = [];
          for (let offset: number | null = 0; offset !== null;) {
            const exchange = await call("read_project_exchange", { offset });
            for (const fragment of exchange.turns) {
              if (turns.at(-1)?.id === fragment.id) turns.at(-1)!.text += fragment.text;
              else turns.push(fragment);
            }
            offset = exchange.nextOffset;
          }
          assert.equal(turns.length, 2);
          assert.equal(turns[1].role, "assistant");
          if (limit === 16) assert.equal(turns[0].text, `Orchard draining still matters. ${"An unrelated detail. ".repeat(3090)}`);
          const text = `The orchard limit is ${limit}.`;
          const proposal = { requestKey: "fixture", operation: "insert", targetTopicId: topicId, text, reason: "Pinned evidence.",
            levels: { headline: text, bullets: ["Project scope", "Recorded limit", "Capacity setting"].map(label =>
              ({ text: `**${label}:** ${text}`, citations: [0] })), sentenceSpans: [{ start: 0, end: text.length, citations: [0] }] } };
          const quote = turns[0].text.slice(0, 40);
          const turnRef = { turnId: turns[0].id, start: 0, end: quote.length, quote };
          assert.equal((await call("propose_change", { ...proposal, projectClaim: "current_behavior", evidenceRefs: [turnRef] })).error, "invalid_input");
          assert.equal((await call("propose_change", { ...proposal, projectClaim: "rationale",
            evidenceRefs: [{ ...turnRef, end: turnRef.end + 1 }] })).error, "quote_not_in_turn");
          const valid = limit === 12 ? { ...proposal, projectClaim: "rationale", evidenceRefs: [turnRef] } :
            { ...proposal, projectClaim: "current_behavior", evidenceRefs: [{ codePath: source.imports[0], from: 1, to: 1, quote: `export const limit = ${limit};` }] };
          assert.equal((await call("propose_change", valid)).proposalId, id);
          assert.equal((await call("save_project_progress", { areas: { [area.area]: area.fingerprint } })).staged, 1);
          assert.equal((await call("complete_intake", { processedPartIds: [id], proposalIds: [id], skipReason: "Fixture complete." })).completionPending, true);
          if (providerFailure) throw new Error("fixture provider interrupted");
          return request.validate("Finished.");
        } catch (error) {
          if (!providerFailure) t.diagnostic(String(error));
          throw error;
        } finally { lines.close(); socket.destroy(); }
      },
    }),
  });
  const job = {
    id, location_id: "fixture", device_id: id, created_by_clerk_user_id: "owner", kind: "studio.knowledge_agent",
    lease_token: id, lease_expires_at: new Date(Date.now() + 60_000).toISOString(), attempts: 1, max_attempts: 1,
    route: { candidates: [{ kind: "device_codex", deviceId: id }] },
    payload: { subjectId: id, topicId, sourceRevisionId: id, capability: id, promptVersion: knowledgeAgentVersion, learn: true, answerOnly: true,
      projectAccess: grant, projectTopic: { name: marker, terms: [marker] },
      runBudget: { unitTokens: 96_000, remainingTokens: 150_000, unitMs: 60_000, remainingMs: 120_000,
        deadline: new Date(Date.now() + 60_000).toISOString(), paidMicros: 0 } },
  };
  const context = { workerId: "fixture", signal: new AbortController().signal };
  await handler(job, context);
  assert.equal(staged?.remaining, 0);
  assert.equal(dispatched, 1);
  saved = { savedAreas: Object.fromEntries(Object.entries(progress).map(([key, value]) => [key, { ...(value as object),
    dependencies: (staged?.dependencies as Record<string, unknown>)[key] }])), savedCommit: firstCommit, overviewRevision: id,
    conversationFingerprint: staged?.conversationFingerprint, selection: staged?.selection, exchanges: staged?.exchanges };
  const noOp = await handler(job, context) as { projectUnchanged?: boolean };
  assert.equal(noOp.projectUnchanged, true);
  assert.equal(dispatched, 1);

  await writeFile(f.code, "export const limit = 16;\n");
  f.git("add", ".");
  f.git("commit", "-m", "Adjust orchard limit");
  await appendFile(f.path, encode([message("user", `Orchard draining still matters. ${"An unrelated detail. ".repeat(3090)}`, 2),
    message("assistant", "The whole exchange is available now.", 3)]));
  staged = undefined;
  await assert.rejects(handler(job, context), { code: "knowledge_exchange_too_large" });
  assert.equal(dispatched, 1);
  assert.equal(staged, undefined);
  capacity = 128_000;
  providerFailure = true;
  await assert.rejects(handler(job, context), { code: "knowledge_comparison_failed" });
  assert.equal(staged, undefined);
  providerFailure = false;
  await handler(job, context);
  assert.notDeepEqual((staged as unknown as Record<string, unknown>).exchanges, saved.exchanges);
  assert.equal(dispatched, 3);

  allow = false;
  await assert.rejects(handler(job, context));
  assert.equal(dispatched, 3);
  await assert.rejects(handler({ ...job, payload: { ...job.payload, projectAccess: { ...grant, policy: { ...f.policy, localOnly: true } } } }, context));
  assert.equal(dispatched, 3);
});

test("the production Ollama handler fits paste, overview and topic prompts at 16384 context and keeps the last whole cursor", async t => {
  const f = await fixture(t);
  const marker = "Orchard";
  const quote = "export const orchardLimit = limit;";
  await writeFile(join(f.root, "app/orchard/page.ts"),
    `import { limit } from "@/lib/drain/config";\n${quote}\nconst password = "fictional-redaction-marker";\n`);
  f.git("commit", "-am", "Add orchard example");
  const pin = f.git("rev-parse", "HEAD");
  const reason = "Orchard needs recovery time.";
  const small = [f.header, message("user", reason, 0), message("assistant", "I recorded the participant's reason.", 1)];
  await writeFile(f.path, encode(small));
  const grant = { version: 1, id, locationId: "fixture", app: "substo", subjectId: id, requester: "owner", deviceId: id,
    rootId: (await projectRootIdentity(f.root))!, registration: id, policy: { ...f.policy, localOnly: true } };
  const model = { name: "orchard:4b", digest: "a".repeat(64), context: 16_384 };
  const localRoute = { kind: "device_ollama", deviceId: id, model: model.name, digest: model.digest, context: model.context };
  const vendor = { kind: "device_codex", deviceId: id };
  const routes = { knowledgeProjectOllamaVersion: 1, candidates: [localRoute] };

  let task: "paste" | "overview" | "topic" = "paste";
  let turns = 0;
  let privateCalls = 0;
  let vendorCalls = 0;
  let authorized = true;
  let cloudDisabled = true;
  let digest = model.digest;
  let reportFit = 80;
  let mode: "valid" | "bad-proof" | "timeout" = "valid";
  let progress: Record<string, unknown> = {};
  let saved: Record<string, unknown> = { savedAreas: {} };
  let checkpoint: Record<string, unknown> | undefined;
  let finalizations = 0;
  const measuredStarts: Record<string, number> = {};
  const measuredPeaks: Record<string, number> = {};
  const statement = "The orchard route uses the configured limit.";
  const levels = { headline: "Orchard route limit", bullets: ["Project scope", "Recorded limit", "Capacity setting"].map(label =>
    ({ text: `**${label}:** ${statement}`, citations: [0] })), sentenceSpans: [{ start: 0, end: statement.length, citations: [0] }] };

  const ollama = new KnowledgeOllama(async (url, init) => {
    const endpoint = new URL(String(url));
    assert.equal(endpoint.origin, "http://127.0.0.1:11434");
    assert.equal(new Headers(init?.headers).get("authorization"), null);
    if (endpoint.pathname === "/api/status") return Response.json({ cloud: { disabled: cloudDisabled } });
    if (endpoint.pathname === "/api/tags") return Response.json({ models: [{ ...model, digest, size: 2 * 1024 ** 3 }] });
    if (endpoint.pathname === "/api/version") return Response.json({ version: "0.12.0" });
    if (endpoint.pathname === "/api/show") return Response.json({ capabilities: ["completion"], model_info: {
      "general.architecture": "orchard", "orchard.context_length": model.context, "orchard.block_count": 24,
      "orchard.attention.head_count": 8, "orchard.attention.head_count_kv": 2, "orchard.embedding_length": 1024,
    } });
    assert.equal(endpoint.pathname, "/api/chat");
    const { messages, model: selected, truncate, shift, format, options } = JSON.parse(String(init?.body));
    assert.equal(selected, model.name);
    assert.equal(truncate, false);
    assert.equal(shift, false);
    assert.ok(options.num_ctx <= model.context);
    const respond = (value: object) => Response.json({ model: model.name, done: true, done_reason: "stop",
      message: { content: JSON.stringify(value) }, prompt_eval_count: 81, eval_count: 19 });
    if (format.properties.ready) return respond({ ready: mode !== "bad-proof" });
    privateCalls++;
    assert.doesNotMatch(JSON.stringify(messages), /fictional-redaction-marker|studio_device_/);
    assert.ok(!JSON.stringify(messages).includes(f.home));
    if (mode === "timeout") throw new DOMException("Fixture request timed out", "TimeoutError");
    const bound = 512 + Buffer.byteLength(JSON.stringify(messages)) + Buffer.byteLength(JSON.stringify(format));
    assert.ok(bound + 256 <= options.num_ctx);
    measuredPeaks[task] = Math.max(measuredPeaks[task] ?? 0, bound);
    const inventory = messages[0].content.split("\nTools:\n")[1].split("\n");
    assert.deepEqual(inventory.map((tool: string) => tool.split(" ")[0]), format.properties.tool.enum);
    assert.equal(format.properties.tool.enum.includes("read_project_exchange"), task === "topic");
    assert.equal(format.properties.tool.enum.includes("read_source_chunk"), task !== "paste");
    assert.equal(format.properties.tool.enum.includes("read_thread"), false);
    assert.equal(inventory.filter((tool: string) => tool.startsWith("complete_intake ")).length, 1);
    const call = (tool: string, input: object = {}, summary?: string) => respond({ tool, input, ...(summary && { summary }) });
    const read = (tool: string) => messages.slice(2).flatMap(({ role, content }: { role: string; content: string }) => {
      if (role !== "user") return [];
      const msg = JSON.parse(content);
      return msg.tool === tool ? [msg.result] : [];
    }).at(-1);
    const taskPrompt = JSON.parse(messages[1].content.split("\n")[0]);
    assert.deepEqual(taskPrompt.editorialPreferences, task === "overview" ? undefined : editorialPreferences);
    if (task !== "overview") assert.match(taskPrompt.editorialScope, /only to shape proposals/);
    if (++turns === 1) {
      measuredStarts[task] = bound;
      assert.ok(bound < 7000);
      assert.match(messages[1].content, /Teach orchard care/);
      assert.doesNotMatch(messages[1].content, /Large unused outline/);
    }
    if (!read("list_outline")) return call("list_outline", { depth: 1 });
    if (!read("search_knowledge")) return call("search_knowledge", { query: marker, limit: 3 });
    if (task === "paste") {
      assert.equal(read("read_source_chunk").text, "The orchard route uses the configured limit.");
      if (!read("propose_paste_change")) return call("propose_paste_change", { requestKey: "paste", targetTopicId: topicId, baseVersions: {},
        evidenceRefs: [{ chunkId: id, quote: statement }], reason: "New fact.", operation: "add", text: statement,
        independentClaims: [statement], levels });
      return call("complete_intake", { processedPartIds: [id], proposalIds: [id] });
    }
    const map = read("read_project_map");
    if (!map) return call("read_project_map");
    const area = map.areas.find((row: { area: string }) => row.area === "app/orchard");
    if (!read("read_code")) return call("read_code", { path: "app/orchard/page.ts", from: 1, to: 4 });
    assert.match(read("read_code").text, /\[redacted\]/);
    assert.ok(read("read_code").text.includes(quote));
    if (!read("read_project_details")) return call("read_project_details", { kind: "commits" });
    if (task === "topic") {
      const exchange = read("read_project_exchange");
      if (!exchange) return call("read_project_exchange");
      assert.deepEqual(exchange.turns.map((turn: { text: string }) => turn.text), [reason, "I recorded the participant's reason."]);
    }
    if (!read("propose_change")) return call("propose_change", { requestKey: task, targetTopicId: topicId,
      operation: "insert", text: statement, levels, reason: "Pinned evidence.",
      evidenceRefs: [{ codePath: "app/orchard/page.ts", from: 2, to: 2, quote }],
      ...(task === "topic" ? { projectClaim: "current_behavior" } : {}) });
    if (!read("save_project_progress")) return call("save_project_progress", { areas: { [area.area]: area.fingerprint } });
    if (!read("read_source_chunk")) return call("read_source_chunk", { sourceRevisionId: id });
    return call("complete_intake", { processedPartIds: [id], proposalIds: [id], skipReason: "Request only." }, "Compared the committed orchard route.");
  }, () => ({ totalBytes: 8 * 1024 ** 3, freePercent: reportFit, level: 1, swapUsedMb: 0, cpuLoad: 0.1 }));
  const handler = createKnowledgeAgentHandler({
    deviceId: id, credentials: { origin: "http://localhost", token: `studio_device_${"a".repeat(43)}` }, enabled: () => true,
    ollama, repositories: async () => [f.root], conversationHome: f.home,
    usage: async () => { vendorCalls++; return {}; },
    adapter: () => { vendorCalls++; throw new Error("Vendor dispatch attempted"); },
    fetcher: async (url, init) => {
      assert.equal(new URL(String(url)).origin, "http://localhost");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.leaseToken, id);
      assert.equal(body.capability, id);
      let data: Record<string, unknown>;
      switch (body.tool) {
        case "project_access": data = authorized ? { grant, commit: body.input.commit } : {}; break;
        case "read_project_map": data = saved; break;
        case "list_outline": data = { items: [{ id: topicId, name: marker }] }; break;
        case "search_knowledge": data = { items: [] }; break;
        case "read_source_chunk": data = task === "paste" ? { partId: id, text: statement } : { partId: id }; break;
        case "propose_paste_change": assert.equal(body.input.evidenceRefs[0].quote, statement); data = { proposalId: id }; break;
        case "propose_change":
          assert.equal(body.input.evidenceRefs[0].quote, quote);
          assert.deepEqual(body.projectBlobs, [f.git("rev-parse", "HEAD:app/orchard/page.ts")]);
          data = { proposalId: id }; break;
        case "save_project_progress":
          assert.equal(body.input.commit, pin);
          progress = Object.fromEntries(Object.entries(body.input.areas).map(([name, fingerprint]) => [name, { fingerprint, commit: pin }]));
          data = { staged: 1 }; break;
        case "project_overview_checkpoint":
        case "project_topic_checkpoint": checkpoint = body.input; data = { ready: true }; break;
        case "complete_intake": finalizations++; data = { completeRequested: true }; break;
        default: throw new Error("Unexpected broker call");
      }
      return Response.json({ ok: true, data });
    },
  });
  const base = { id, location_id: "fixture", device_id: id, created_by_clerk_user_id: "owner", kind: "studio.knowledge_agent",
    lease_token: id, lease_expires_at: new Date(Date.now() + 60_000).toISOString(), attempts: 1, max_attempts: 1,
    payload: { subjectId: id, topicId, sourceRevisionId: id, capability: id, promptVersion: knowledgeAgentVersion,
      subjectInstructions: { goal: "Teach orchard care", lenses: ["how_to"], outline: Array.from({ length: 350 }, () =>
        ({ id, parentId: null, name: "Large unused outline" })) },
      runBudget: { unitTokens: 96_000, remainingTokens: 96_000, unitMs: 60_000, remainingMs: 120_000,
        deadline: new Date(Date.now() + 60_000).toISOString(), paidMicros: 0 } } };
  const context = { workerId: "fixture", signal: new AbortController().signal };
  const editorialPreferences = ["Keep outreach plans separate from current orchard rules."];
  const paste = { ...base, payload: { ...base.payload, pasteSubmissionId: id, pasteProposalVersion: 1, localOnly: true, requiredDeviceId: id, editorialPreferences },
    route: { candidates: [localRoute, vendor, { kind: "openai_key" }] } };
  mode = "bad-proof";
  await assert.rejects(handler(paste, context), { code: "local_model_unavailable" });
  assert.equal(privateCalls, 0);
  mode = "valid";
  const pasteReceipt = knowledgeAgentCompletion.parse(await handler(paste, context));
  assert.ok("pasteCheckpoint" in pasteReceipt && pasteReceipt.pasteCheckpoint?.proposalIds[0] === id);

  const project = { ...base, payload: { ...base.payload, learn: true, answerOnly: true, projectAccess: grant }, route: routes };
  task = "overview";
  turns = 0;
  const overviewReceipt = knowledgeAgentCompletion.parse(await handler({ ...project, payload: { ...project.payload, topicId: id } }, context));
  assert.ok("provider" in overviewReceipt && overviewReceipt.provider === "ollama");
  assert.equal(checkpoint?.historyPending, false);
  assert.equal(checkpoint?.completed, 1);
  assert.equal(finalizations, 1);

  task = "topic";
  turns = 0;
  const topic = { ...project, payload: { ...project.payload, editorialPreferences, projectTopic: { name: marker, terms: [marker] } } };
  const topicReceipt = knowledgeAgentCompletion.parse(await handler(topic, context));
  assert.ok("usage" in topicReceipt && topicReceipt.usage?.input === 81 * turns);
  assert.equal(finalizations, 2);
  assert.equal(Object.keys(checkpoint?.exchanges as object).length, 1);
  saved = { savedAreas: progress, savedCommit: pin, overviewRevision: id, selection: checkpoint?.selection,
    exchanges: checkpoint?.exchanges, exchangeIndex: checkpoint?.exchangeIndex };
  const priorCursor = structuredClone(saved);
  checkpoint = undefined;
  await appendFile(f.path, encode([message("user", `Orchard ${"other context ".repeat(1100)}`, 2),
    message("assistant", "The whole exchange remains unread.", 3)]));
  const inferred = privateCalls;
  await assert.rejects(handler(topic, context), { code: "knowledge_exchange_too_large" });
  assert.equal(privateCalls, inferred);
  assert.deepEqual(saved, priorCursor);
  assert.equal(checkpoint, undefined);
  assert.equal(finalizations, 2);

  await writeFile(f.path, encode(small));
  cloudDisabled = false;
  await assert.rejects(handler(topic, context), { code: "local_model_unavailable" });
  cloudDisabled = true;
  digest = "b".repeat(64);
  await assert.rejects(handler(topic, context), { code: "local_model_unavailable" });
  digest = model.digest;
  reportFit = 10;
  await assert.rejects(handler(topic, context), { code: "local_model_unavailable" });
  reportFit = 80;
  authorized = false;
  await assert.rejects(handler(topic, context), { code: "knowledge_project_scope" });
  authorized = true;
  await assert.rejects(handler({ ...topic, route: { ...routes, candidates: [localRoute, vendor] } }, context), { code: "knowledge_project_scope" });
  await assert.rejects(handler({ ...topic, route: { candidates: [localRoute] } }, context), { code: "knowledge_project_scope" });
  assert.equal(privateCalls, inferred);
  mode = "timeout";
  await assert.rejects(handler(paste, context), { code: "knowledge_comparison_failed" });
  saved = { savedAreas: {} };
  await assert.rejects(handler(topic, context), { code: "knowledge_comparison_failed" });
  assert.equal(finalizations, 2);
  assert.equal(checkpoint, undefined);
  assert.equal(vendorCalls, 0);
  t.diagnostic(`safe input bounds by task: first ${JSON.stringify(measuredStarts)}, peak ${JSON.stringify(measuredPeaks)}`);
});
