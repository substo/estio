import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { collectKnowledgeConversations, createKnowledgeConversationsHandler, knowledgeT3ConversationCapability, knowledgeConversationEnds, T3_LABELS } from "./knowledge-conversations";
import type { ConversationProgress } from "../knowledge-conversations-policy";
import { redactConversation } from "./knowledge-conversation-redaction";
import { readWatchConfiguration } from "../knowledge-watches-policy";
import type { StudioJob } from "../worker/queue";
import type { StudioJobContext } from "../worker/handlers";
import { t3ConversationSchema } from "../../../studio/tests/knowledge-thread-fixture";

const now = "2026-12-01T10:00:00.000Z";
const later = "2026-12-01T10:04:00.000Z";
const since = "2026-11-02T00:00:00.000Z";
const uuid = "00000000-0000-4000-8000-000000000001";
const encoded = (rows: object[]) => rows.map(row => JSON.stringify(row)).join("\n") + "\n";
const patch = "*** Begin Patch\n*** Update File: lib/feature.ts\n+DO_NOT_COLLECT_PATCH_BODY\n*** End Patch";
const claude = (type: string, cwd: string, content: unknown, stop_reason?: string) =>
  ({ type, cwd, timestamp: now, message: { role: type, content, stop_reason } });
const codex = (role: string, text: string, phase?: string) => ({
  type: "response_item", timestamp: now, payload: { type: "message", role, phase, content: [{ type: role === "user" ? "input_text" : "output_text", text }] },
});
function sql(path: string, input: string) { return execFileSync("/usr/bin/sqlite3", [path, input], { encoding: "utf8" }); }

test("redacts planted credentials, personal contacts, code blocks and pasted agent wrappers", () => {
  const values = [
    "sk-proj-0123456789abcdefgh", "ghp_0123456789abcdefgh", "eyJhbGciOiJIUzI1NiJ9.eyJcdXNlciJ9.sig",
    "postgresql://test:planted-db-pass@localhost/db", "planted-secret-password", "planted-env-value",
    "first.last@example.invalid", "+357 (99) 123 456", "PLANTED_KEY_BODY", "PLANTED_FILE_BODY",
    "THIS_IS_TOOL_OUTPUT", "secret with several words", "user:pass@private.invalid", "plantedHeaderValue123",
  ];
  const sample = [
    "Keep this owner phrasing.", values[0], values[1], values[2], values[3], `password: ${values[4]}`,
    `FEATURE_CONFIG=${values[5]}`, values[6], values[7],
    `-----BEGIN OPENSSH PRIVATE KEY-----\n${values[8]}\n-----END OPENSSH PRIVATE KEY-----`,
    "~~~text\n" + values[9] + "\n~~~", `<tool_output>${values[10]}</tool_output>`,
    `Password: ${values[11]}`, `https://${values[12]}/path`, `Authorization: Bearer ${values[13]}`,
    "Deployed on 2026-12-01 at revision b1a3cb0d.",
  ].join("\n");
  const clean = redactConversation(sample);
  for (const value of values) assert.equal(clean.text.includes(value), false);
  assert.match(clean.text, /Keep this owner phrasing/);
  assert.match(clean.text, /2026-12-01 at revision b1a3cb0d/);
  assert.ok(clean.redactions >= values.length);
});

test("redacts unlabelled subscription, webhook, and opaque secrets", () => {
  const values = [
    "cfut_abcdefghijklmnopqrstuvwxy0123456", "whsec_abcdefghijklmnopqrstuvwxy0123456",
    "sk-abcdefghijklmnopqrstuvwxy0123456", "ghp_abcdefghijklmnopqrstuvwxy0123456",
    "eyJabcdefghijk.eyJlmnoabcdefghijkl.abcdefghijkl",
    "QWERTYUIOPASDFGHJKLZXCVBNMabcd1234==", "aabbccddeeff0011223344556677889900aabbccddeeff00",
  ];
  for (const value of values) assert.equal(redactConversation(value).text, "[redacted]");
});

test("collects scoped Claude, Codex and read-only T3 turns and resumes after saved positions", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "studio-conversations-")));
  const repo = join(home, "Project.Mark");
  const worktree = join(home, ".t3/worktrees/Project.Mark/feature");
  const git = (cwd: string, ...args: string[]) => execFileSync("/usr/bin/git", ["-C", cwd, "-c", "user.email=fixture@example.invalid", "-c", "user.name=Fixture", ...args], { stdio: "ignore" });
  try {
    await mkdir(repo);
    git(repo, "init");
    git(repo, "commit", "--allow-empty", "-m", "Initial fixture");
    git(repo, "worktree", "add", "-b", "fixture", worktree);
    const claudeFile = join(home, ".claude/projects", worktree.replace(/[/.]/g, "-"), uuid + ".jsonl");
    const codexFile = join(home, ".codex/sessions/2026/12/01", "rollout-2026-12-01T10-00-00-" + uuid + ".jsonl");
    const archivedFile = join(home, ".codex/archived_sessions", "rollout-2026-12-01T10-00-00-00000000-0000-4000-8000-000000000002.jsonl");
    const t3File = join(home, ".t3/userdata/statev2.sqlite");
    for (const file of [claudeFile, codexFile, archivedFile, t3File]) await mkdir(dirname(file), { recursive: true });
    const tail = JSON.stringify(claude("user", worktree, "Claude incomplete until the newline"));
    await writeFile(claudeFile, encoded([
      { ...claude("user", worktree, "Claude owner: Keep it in the subject. password=planted-value"), isSidechain: false },
      claude("user", repo + "-unrelated", "DO_NOT_COLLECT_WRONG_CLAUDE"),
      claude("user", worktree, [{ type: "tool_result", content: "DO_NOT_COLLECT_CLAUDE_OUTPUT" }]),
      claude("assistant", worktree, [{ type: "text", text: "DO_NOT_COLLECT_COMMENTARY" },
        { type: "tool_use", name: "Write", input: { file_path: join(worktree, "lib/feature.ts"), content: "DO_NOT_COLLECT_FILE" } },
        { type: "tool_use", name: "Edit", input: { file_path: join(worktree, ".env.local"), content: "DO_NOT_COLLECT_CREDENTIAL" } },
        { type: "tool_use", name: "Bash", input: { command: "git commit -m 'Save subject settings'" } }], "tool_use"),
      claude("assistant", worktree, [{ type: "text", text: "Claude final: The source is editable." }, { type: "image", source: "DO_NOT_COLLECT_IMAGE" }], "end_turn"),
    ]) + tail);
    await writeFile(codexFile, encoded([
      { type: "session_meta", payload: { cwd: worktree } }, codex("user", "Codex owner: Check once a day."),
      codex("assistant", "DO_NOT_COLLECT_CODEX_COMMENTARY", "commentary"),
      { type: "response_item", timestamp: now, payload: { type: "custom_tool_call", name: "apply_patch", input: patch } },
      { type: "response_item", payload: { type: "function_call_output", output: "DO_NOT_COLLECT_CODEX_OUTPUT" } },
      codex("assistant", "Codex final: The watch runs daily.", "final_answer"),
    ]));
    await writeFile(archivedFile, encoded([{ type: "session_meta", payload: { cwd: repo } }, codex("user", "Codex archived owner turn.")]));
    const other = codexFile.replace(uuid, "00000000-0000-4000-8000-000000000003");
    await writeFile(other, encoded([{ type: "session_meta", payload: { cwd: repo + "-other" } }, codex("user", "DO_NOT_COLLECT_CODEX_OTHER")]));
    await symlink(codexFile, codexFile.replace(uuid, "00000000-0000-4000-8000-000000000004"));
    sql(t3File, `
      CREATE TABLE projection_projects(project_id TEXT,workspace_root TEXT,deleted_at TEXT);
      CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT,project_id TEXT,payload_json TEXT,deleted_at TEXT,updated_at TEXT);
      CREATE TABLE orchestration_v2_projection_messages(message_id TEXT,thread_id TEXT,run_id TEXT,role TEXT,streaming INT,created_at TEXT,updated_at TEXT,payload_json TEXT);
      CREATE TABLE orchestration_v2_projection_runs(run_id TEXT,status TEXT,completed_at TEXT);
      INSERT INTO projection_projects VALUES('project','${repo}',NULL),('other','${repo}-other',NULL);
      INSERT INTO orchestration_v2_projection_threads VALUES
        ('thread','project',json_object('worktreePath','${worktree}'),NULL,'${later}'),
        ('unrelated','other',json_object('worktreePath','${repo}-other'),NULL,'${later}');
      INSERT INTO orchestration_v2_projection_runs VALUES ('run','completed','${later}');
      INSERT INTO orchestration_v2_projection_messages VALUES
        ('a','thread','run','user',0,'${now}','${now}',json_object('text','T3 owner: keep the original words.','createdBy','user')),
        ('b','thread','run','assistant',0,'${now}','${now}',json_object('text','DO_NOT_COLLECT_T3_PROGRESS')),
        ('c','thread','run','assistant',0,'${later}','${later}',json_object('text','T3 final: the update needs approval.')),
        ('d','thread',NULL,'assistant',1,'${later}','${later}',json_object('text','DO_NOT_COLLECT_T3_STREAMING')),
        ('e','unrelated','run','user',0,'${now}','${now}',json_object('text','DO_NOT_COLLECT_T3_WRONG_PROJECT','createdBy','user')),
        ('f','thread',NULL,'user',0,'${later}','${later}',json_object('text','DO_NOT_COLLECT_T3_AGENT_MESSAGE','createdBy','agent')),
        ('server','thread','run','user',0,'${now}','${now}',json_object('text','DO_NOT_COLLECT_SERVER_PROMPT','createdBy','user','creationSource','server'));
      INSERT INTO orchestration_v2_projection_runs VALUES ('run2','completed','2026-12-01T10:06:00.000Z');
    `);
    const args = { repoPath: repo, agents: ["claude_code", "codex", "t3_code"] as const, since };
    const batch = await collectKnowledgeConversations({ ...args, agents: [...args.agents] }, { home });
    assert.equal(await knowledgeT3ConversationCapability(home), "readable");
    assert.equal(batch.t3, "readable");
    // An owner message still waiting for its answer (the archived Codex session) is held back, never delivered alone.
    assert.equal(batch.turns.length, 8);
    assert.deepEqual(new Set(batch.turns.map(turn => turn.agent)), new Set(args.agents));
    assert.match(JSON.stringify(batch.turns), /commit: Save subject settings/);
    assert.match(JSON.stringify(batch.turns), /Edited lib\/feature.ts/);
    assert.doesNotMatch(JSON.stringify(batch.turns), /DO_NOT_COLLECT|incomplete|planted-value|\.env\.local/);
    assert.equal(batch.redactions, 1);

    await writeFile(join(home, ".codex/session_index.jsonl"), encoded([{ id: uuid, thread_name: "Daily watch decisions" }]));
    const named = await collectKnowledgeConversations({ ...args, agents: ["codex"], projectLoop: true,
      learning: { kind: "thread", ref: "dAiLy WaTcH DeCiSiOnS" } }, { home });
    assert.equal(named.resolution?.status, "matched");
    assert.ok(named.turns.some(turn => turn.text.includes("watch runs daily")));
    const explicit = await collectKnowledgeConversations({ ...args, agents: ["codex"], projectLoop: true,
      learning: { kind: "thread", ref: uuid }, positions: named.positions }, { home });
    assert.deepEqual(explicit.turns, []);
    const topic = await collectKnowledgeConversations({ ...args, agents: ["claude_code", "codex"], projectLoop: true,
      learning: { kind: "topic", topicId: uuid, terms: ["Editable source", "The source is editable"] } }, { home });
    assert.ok(topic.turns.some(turn => turn.text.includes("source is editable")));
    assert.ok(topic.turns.every(turn => turn.agent === "claude_code"));

    // Codex moves archived files across directories without changing their identity.
    await rename(codexFile, join(dirname(archivedFile), codexFile.split("/").pop()!));
    await appendFile(claudeFile, "\n");
    sql(t3File, `INSERT INTO orchestration_v2_projection_messages VALUES
      ('g','thread',NULL,'user',0,'${later}','${later}',json_object('text','New T3 owner turn','createdBy','user'));`);
    // Owner messages without a final answer are held until the answer arrives, so an exchange is never split.
    const held = await collectKnowledgeConversations({ ...args, agents: [...args.agents], positions: batch.positions }, { home });
    assert.deepEqual(held.turns, []);
    await appendFile(claudeFile, encoded([claude("assistant", worktree, [{ type: "text", text: "Claude answer to the late message." }], "end_turn")]));
    sql(t3File, `INSERT INTO orchestration_v2_projection_messages VALUES
      ('h','thread','run2','assistant',0,'2026-12-01T10:06:00.000Z','2026-12-01T10:06:00.000Z',json_object('text','T3 answer to the late message.'));`);
    const next = await collectKnowledgeConversations({ ...args, agents: [...args.agents], positions: batch.positions }, { home });
    assert.deepEqual(next.turns.map(turn => turn.text), ["Claude incomplete until the newline", "Claude answer to the late message.", "New T3 owner turn", "T3 answer to the late message."]);
    const done = await collectKnowledgeConversations({ ...args, agents: [...args.agents], positions: { ...batch.positions, ...next.positions } }, { home });
    assert.equal(done.turns.length, 0);

    // A conversation over the per-call budget is split only between exchanges and no message is ever cut.
    const bigTurn = "Owner explains approved workflow ".repeat(600);
    await appendFile(claudeFile, encoded(Array.from({ length: 30 }, (_, i) => [claude("user", worktree, bigTurn + i),
      claude("assistant", worktree, [{ type: "text", text: "Answer " + i }], "end_turn")]).flat()));
    const saved = { ...batch.positions, ...next.positions };
    const limited = await collectKnowledgeConversations({ ...args, agents: ["claude_code"], positions: saved }, { home });
    assert.equal(limited.more, true);
    assert.ok(limited.turns.length >= 2 && limited.turns.length < 60 && limited.turns.length % 2 === 0);
    assert.ok(limited.turns.filter(turn => turn.role === "user").every(turn => turn.text.length === (bigTurn + "0").length || turn.text.startsWith(bigTurn)));
    assert.equal(limited.turns.at(-1)!.role, "assistant");
    const continued = await collectKnowledgeConversations({ ...args, agents: ["claude_code"], positions: { ...saved, ...limited.positions } }, { home });
    assert.ok(continued.turns.length > 0);
    assert.equal(continued.turns[0].role, "user");
    assert.notEqual(continued.turns[0].text, limited.turns[0].text);

    const handler = createKnowledgeConversationsHandler({ enabled: () => true, repositories: () => [repo] });
    await assert.rejects(() => handler({ payload: { repoPath: worktree, agents: ["codex"], backfillDays: 30, since } } as unknown as StudioJob,
      { signal: new AbortController().signal } as StudioJobContext), /Allow this checkout/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("conversation watches default to internal Ask and bound their target", () => {
  const request = { sourceType: "agent_conversations", cadenceHours: 24,
    target: { repoPath: "/checkout", agents: ["t3_code", "codex"], backfillDays: 30 } } as const;
  const config = readWatchConfiguration(request);
  assert.equal(config.trustAutoApply, false);
  assert.equal(config.authority, "internal");
  assert.deepEqual(config.target, { repoPath: "/checkout", agents: ["codex", "t3_code"], backfillDays: 30 });
  assert.throws(() => readWatchConfiguration({ ...request, target: { ...request.target, agents: [] } }));
  assert.throws(() => readWatchConfiguration({ ...request, target: { ...request.target, backfillDays: 999 } }));
});

test("backfills from the first conversation with progress, and Quick test reads only the newest conversation", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "studio-conversations-all-")));
  const repo = join(home, "Proj");
  try {
    await mkdir(repo);
    execFileSync("/usr/bin/git", ["-C", repo, "init"], { stdio: "ignore" });
    const dir = join(home, ".claude/projects", repo.replace(/[/.]/g, "-"));
    await mkdir(dir, { recursive: true });
    const filler = "approved wording ".repeat(1250);
    const turns = (count: number, day: string) => Array.from({ length: count }, (_, i) => [{
      ...claude("user", repo, `Owner decision ${day} number ${i} ${filler}`), timestamp: `2026-${day}T10:${String(i).padStart(2, "0")}:00.000Z`,
    }, { ...claude("assistant", repo, [{ type: "text", text: `Answer ${day} number ${i}` }], "end_turn"), timestamp: `2026-${day}T10:${String(i).padStart(2, "0")}:30.000Z` }]).flat();
    const oldFile = join(dir, "00000000-0000-4000-8000-0000000000a1.jsonl");
    const newFile = join(dir, "00000000-0000-4000-8000-0000000000a2.jsonl");
    await writeFile(oldFile, encoded(turns(15, "01-05")));
    await writeFile(newFile, encoded(turns(15, "11-20")));
    const { utimes } = await import("node:fs/promises");
    await utimes(oldFile, new Date("2026-01-06"), new Date("2026-01-06"));
    await utimes(newFile, new Date("2026-11-21"), new Date("2026-11-21"));
    const epoch = "1970-01-01T00:00:00.000Z";
    const seen: string[] = [];
    let positions: Record<string, number | string> = {};
    let progress: ConversationProgress | undefined;
    let batches = 0;
    for (;;) {
      const batch = await collectKnowledgeConversations({ repoPath: repo, agents: ["claude_code"], since: epoch, positions, progress }, { home });
      batches++;
      // Whole exchanges only: every batch starts at an owner message and ends on a final answer.
      assert.equal(batch.turns[0].role, "user");
      assert.equal(batch.turns.at(-1)!.role, "assistant");
      seen.push(...batch.turns.map(turn => turn.text));
      positions = { ...positions, ...batch.positions };
      progress = batch.progress;
      if (!batch.more) break;
      assert.ok(batches < 10);
    }
    assert.ok(batches >= 2, "an over-budget conversation takes more than one batch");
    assert.equal(seen.length, 60);
    assert.equal(new Set(seen).size, 60, "a resumed backfill never repeats an exchange");
    assert.match(seen[0], /01-05 number 0 /);
    assert.equal(seen.every(text => text.startsWith("Answer") || text.endsWith(filler.trim())), true);
    assert.equal(progress?.read, 60);
    assert.equal(progress?.complete, true);
    const quick = await collectKnowledgeConversations({ repoPath: repo, agents: ["claude_code"], since: epoch, quickTest: true }, { home });
    assert.ok(quick.turns.length > 0 && quick.turns.length < 30);
    assert.equal(quick.turns[0].role, "user");
    assert.match(quick.turns.at(-1)!.text, /Answer 11-20 number 14/);
    assert.deepEqual(quick.positions, {});
    assert.equal(quick.more, false);
    assert.equal(quick.progress, undefined);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("T3 Code: maps threads by worktree, project root and T3 worktree folder, labels sub-agent threads, resumes by cursor and reports an unreadable schema", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "studio-t3-")));
  const repo = join(home, "Proj");
  const t3File = join(home, ".t3/userdata/statev2.sqlite");
  const t = (n: number) => `2026-12-01T10:${String(n).padStart(2, "0")}:00.000Z`;
  const thread = (id: string, project: string, updated: string, payload: object) => `INSERT INTO orchestration_v2_projection_threads VALUES
    ('${id}','${project}','Title ${id}','codex','full-access','default',NULL,'${t(0)}','${updated}',NULL,NULL,json('${JSON.stringify(payload)}'),NULL);`;
  const message = (id: string, threadId: string, run: string | null, role: string, minute: number, payload: object, streaming = 0) =>
    `INSERT INTO orchestration_v2_projection_messages VALUES('${id}','${threadId}',${run ? `'${run}'` : "NULL"},NULL,'${role}',${streaming},'${t(minute)}','${t(minute)}',json('${JSON.stringify(payload).replaceAll("'", "''")}'));`;
  const run = (id: string, threadId: string, minute: number, status = "completed") =>
    `INSERT INTO orchestration_v2_projection_runs VALUES('${id}','${threadId}',1,'codex',NULL,'${status}','${t(minute)}',${status === "completed" ? `'${t(minute)}'` : "NULL"},'{}',NULL);`;
  try {
    await mkdir(repo);
    execFileSync("/usr/bin/git", ["-C", repo, "init"], { stdio: "ignore" });
    await mkdir(dirname(t3File), { recursive: true });
    const stale = join(home, ".t3/worktrees/Proj/old-branch"); // deleted worktree: no longer Git-registered
    sql(t3File, `${t3ConversationSchema}
      INSERT INTO projection_projects(project_id,title,workspace_root,created_at,updated_at) VALUES('p','P','${repo}','${t(0)}','${t(0)}'),('o','Other','${home}/Other','${t(0)}','${t(0)}');
      ${thread("root", "p", t(9), { lineage: { parentThreadId: null } })}
      ${thread("gone", "o", t(9), { worktreePath: stale, lineage: { parentThreadId: null } })}
      ${thread("child", "p", t(9), { lineage: { parentThreadId: "root", relationshipToParent: "subagent" } })}
      ${thread("launched", "p", t(9), { lineage: { parentThreadId: null } })}
      ${thread("elsewhere", "o", t(9), { lineage: { parentThreadId: null } })}
      ${run("r3", "root", 9)}${run("r1", "root", 2)}${run("r2", "root", 4, "running")}${run("rc", "child", 6)}${run("rg", "gone", 3)}${run("rl", "launched", 5)}
      ${message("m1", "root", null, "user", 1, { text: "Owner: decide one thing.", createdBy: "user" })}
      ${message("m2", "root", "r1", "assistant", 2, { text: "Final answer one.", createdBy: "agent" })}
      ${message("m3", "root", null, "user", 3, { text: "NOT_OWNER_CHATTER", createdBy: "agent", senderThreadId: "x" })}
      ${message("m4", "root", null, "user", 3, { text: "NOT_NOTIFICATION", createdBy: "agent", delegatedCompletion: { id: "c" } })}
      ${message("m5", "root", "r2", "assistant", 4, { text: "NOT_RUNNING_FINAL" })}
      ${message("m6", "root", "r1", "assistant", 2, { text: "NOT_STREAMING" }, 1)}
      ${message("c1", "child", null, "user", 5, { text: "Please research the cache. password=planted-sub", createdBy: "agent", senderThreadId: "root" })}
      ${message("c2", "child", "rc", "assistant", 6, { text: "Cache is safe to remove.", createdBy: "agent" })}
      ${message("g1", "gone", null, "user", 2, { text: "Owner in a deleted worktree.", createdBy: "user" })}
      ${message("g2", "gone", "rg", "assistant", 3, { text: "Answer in the deleted worktree.", createdBy: "agent" })}
      ${message("l1", "launched", null, "user", 4, { text: "Build the thing.", createdBy: "agent" })}
      ${message("l2", "launched", "rl", "assistant", 5, { text: "Built.", createdBy: "agent" })}
      ${message("x1", "elsewhere", null, "user", 2, { text: "NOT_THIS_PROJECT", createdBy: "user" })}
    `);
    assert.equal(await knowledgeT3ConversationCapability(home), "readable");
    const args = { repoPath: repo, agents: ["t3_code" as const], since };
    const first = await collectKnowledgeConversations(args, { home });
    const text = first.turns.map(turn => turn.text);
    assert.equal(first.t3, "readable");
    assert.ok(text.includes("Owner: decide one thing.") && text.includes("Final answer one."));
    assert.ok(text.includes("Owner in a deleted worktree."));
    assert.ok(text.some(entry => entry.startsWith(T3_LABELS.childBrief + "Please research the cache.")));
    assert.ok(text.includes(T3_LABELS.childResult + "Cache is safe to remove."));
    assert.ok(text.includes(T3_LABELS.agentBrief + "Build the thing."));
    assert.doesNotMatch(JSON.stringify(first.turns), /NOT_|planted-sub/);
    assert.equal(first.turns.filter(turn => turn.role === "user").every(turn => !turn.text.startsWith("[")), true);
    assert.equal(first.turns.find(turn => turn.text.startsWith(T3_LABELS.childBrief))?.role, "assistant");
    assert.ok(first.redactions >= 1);

    // Incremental: nothing new until a message arrives, then only the new turn.
    const positions = first.positions;
    assert.equal((await collectKnowledgeConversations({ ...args, positions }, { home })).turns.length, 0);
    sql(t3File, message("m7", "root", null, "user", 8, { text: "Owner: a later decision.", createdBy: "user" }));
    assert.equal((await collectKnowledgeConversations({ ...args, positions }, { home })).turns.length, 0, "an unanswered owner message waits for its answer");
    sql(t3File, message("m8", "root", "r3", "assistant", 9, { text: "Final answer two.", createdBy: "agent" }));
    const next = await collectKnowledgeConversations({ ...args, positions }, { home });
    assert.deepEqual(next.turns.map(turn => turn.text), ["Owner: a later decision.", "Final answer two."]);

    const baseline = await knowledgeConversationEnds(repo, args.agents, { home });
    assert.ok(Object.keys(baseline.positions).length >= 4);
    assert.deepEqual((await collectKnowledgeConversations({ ...args, projectLoop: true, positions: baseline.positions }, { home })).turns, []);

    // A named request gets its own empty cursor map even when the automatic watch was seeded at the end.
    const threadInput = { ...args, projectLoop: true, learning: { kind: "thread" as const, ref: "t3-thread://v1/root" } };
    const byId = await collectKnowledgeConversations(threadInput, { home });
    assert.equal(byId.resolution?.status, "matched");
    assert.deepEqual(byId.threadRead, { exchanges: 3, subagents: 1, skipped: 0 });
    assert.equal(byId.more, false);
    assert.deepEqual(byId.turns.map(turn => turn.text), [
      "Owner: decide one thing.", "Final answer one.",
      T3_LABELS.childResult + "Cache is safe to remove.",
      "Owner: a later decision.", "Final answer two.",
    ]);
    const byTitle = await collectKnowledgeConversations({ ...threadInput, learning: { kind: "thread", ref: "T3 Code thread called “tItLe   RoOt”" } }, { home });
    assert.deepEqual(byTitle.positions, byId.positions);
    const byChild = await collectKnowledgeConversations({ ...threadInput, learning: { kind: "thread", ref: "t3-thread://v1/child" } }, { home });
    assert.deepEqual(byChild.turns, byId.turns);
    const both = byId.positions;
    assert.deepEqual((await collectKnowledgeConversations({ ...threadInput, positions: both }, { home })).turns, []);

    sql(t3File, Array.from({ length: 42 }, (_, i) =>
      run(`fresh-r${i}`, "root", 10 + i) +
      message(`fresh-u${i}`, "root", null, "user", 10 + i, { text: `Owner choice number ${i} after explicit learning.`, createdBy: "user" }) +
      message(`fresh-a${i}`, "root", `fresh-r${i}`, "assistant", 10 + i, { text: `New completed exchange ${i}.` })
    ).join(""));
    const fresh = await collectKnowledgeConversations({ ...threadInput, positions: both }, { home });
    assert.deepEqual(fresh.threadRead, { exchanges: 40, subagents: 1, skipped: 2 });
    assert.equal(fresh.more, false);
    assert.equal(fresh.turns[0].text, "Owner choice number 2 after explicit learning.");
    assert.equal(fresh.turns.at(-1)?.text, "New completed exchange 41.");
    const complete = await collectKnowledgeConversations({ ...threadInput, positions: both, conversationAgent: true }, { home });
    assert.deepEqual(complete.threadRead, { exchanges: 42, subagents: 1, skipped: 0 });
    assert.equal(complete.turns[0].text, "Owner choice number 0 after explicit learning.");
    assert.equal(complete.turns.at(-1)?.text, "New completed exchange 41.");
    const missing = await collectKnowledgeConversations({ ...threadInput, learning: { kind: "thread", ref: "Title elsewhere" } }, { home });
    assert.equal(missing.resolution?.status, "missing");
    sql(t3File, "UPDATE orchestration_v2_projection_threads SET title='Title root' WHERE thread_id='launched'");
    const ambiguous = await collectKnowledgeConversations({ ...threadInput, learning: { kind: "thread", ref: "Title root" } }, { home });
    assert.equal(ambiguous.resolution?.status, "ambiguous");
    assert.deepEqual(ambiguous.resolution.choices.map(choice => choice.ref).sort(), ["launched", "root"]);
    // Quick test includes T3 and returns the thread with the newest turn, without positions.
    const quick = await collectKnowledgeConversations({ ...args, quickTest: true }, { home });
    assert.ok(quick.turns.length > 0 && quick.turns.every(turn => turn.agent === "t3_code"));
    assert.equal(quick.turns.at(-1)!.text, "New completed exchange 41.");
    assert.equal(quick.turns[0].text, "Owner: decide one thing.", "Quick test sends the whole conversation");
    assert.deepEqual(quick.positions, {});

    // An unreadable schema is a clear state and never breaks the other agents.
    sql(t3File, "ALTER TABLE orchestration_v2_projection_messages RENAME COLUMN payload_json TO payload_v3;");
    assert.equal(await knowledgeT3ConversationCapability(home), "unavailable");
    const broken = await collectKnowledgeConversations({ ...args, agents: ["claude_code", "t3_code"] }, { home });
    assert.equal(broken.t3, "unavailable");
    assert.equal((await collectKnowledgeConversations({ ...args, quickTest: true }, { home })).t3, "unavailable");
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("T3 Code owns the Claude Code and Codex sessions it started, so each exchange is read once", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "studio-t3-dedupe-")));
  const repo = join(home, "Proj");
  const t3File = join(home, ".t3/userdata/statev2.sqlite");
  const owned = "00000000-0000-4000-8000-0000000000b1";
  const own = "00000000-0000-4000-8000-0000000000b2";
  const t = (n: number) => `2026-12-01T10:${String(n).padStart(2, "0")}:00.000Z`;
  try {
    await mkdir(repo);
    execFileSync("/usr/bin/git", ["-C", repo, "init"], { stdio: "ignore" });
    const dir = join(home, ".claude/projects", repo.replace(/[/.]/g, "-"));
    await mkdir(dir, { recursive: true });
    await mkdir(dirname(t3File), { recursive: true });
    const exchange = (name: string) => encoded([claude("user", repo, `${name} owner message`), claude("assistant", repo, [{ type: "text", text: `${name} final answer` }], "end_turn")]);
    await writeFile(join(dir, owned + ".jsonl"), exchange("Built through T3"));
    await writeFile(join(dir, own + ".jsonl"), exchange("Written in the terminal"));
    sql(t3File, `${t3ConversationSchema}
      CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id TEXT PRIMARY KEY,thread_id TEXT NOT NULL,payload_json TEXT NOT NULL);
      INSERT INTO projection_projects(project_id,title,workspace_root,created_at,updated_at) VALUES('p','P','${repo}','${t(0)}','${t(0)}');
      INSERT INTO orchestration_v2_projection_threads VALUES('th','p','Title','claudeAgent','full-access','default',NULL,'${t(0)}','${t(9)}',NULL,NULL,'{}',NULL);
      INSERT INTO orchestration_v2_projection_provider_threads VALUES('pt','th',json_object('nativeThreadRef',json_object('nativeId','${owned}','strength','strong')));
      INSERT INTO orchestration_v2_projection_runs VALUES('r','th',1,'claudeAgent',NULL,'completed','${t(2)}','${t(2)}','{}',NULL);
      INSERT INTO orchestration_v2_projection_messages VALUES('u','th',NULL,NULL,'user',0,'${t(1)}','${t(1)}',json_object('text','Built through T3 owner message','createdBy','user'));
      INSERT INTO orchestration_v2_projection_messages VALUES('a','th','r',NULL,'assistant',0,'${t(2)}','${t(2)}',json_object('text','Built through T3 final answer'));`);
    const withT3 = await collectKnowledgeConversations({ repoPath: repo, agents: ["claude_code", "t3_code"], since }, { home });
    const texts = withT3.turns.map(turn => turn.text);
        assert.equal(texts.filter(text => text.startsWith("Built through T3")).length, 2, "the T3 exchange is read once");
    assert.ok(texts.includes("Written in the terminal owner message"), "a terminal-only Claude session is still read");
    assert.deepEqual([...new Set(withT3.turns.filter(turn => turn.text.startsWith("Built through T3")).map(turn => turn.agent))], ["t3_code"]);
    const without = await collectKnowledgeConversations({ repoPath: repo, agents: ["claude_code"], since }, { home });
    assert.equal(without.turns.filter(turn => turn.text.startsWith("Built through T3")).length, 2, "without T3 enabled the session file is read");
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("an oversized Knowledge exchange preserves the cursor after the preceding complete exchange", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "studio-conversations-budget-")));
  const repo = join(home, "Proj");
  try {
    await mkdir(repo);
    execFileSync("/usr/bin/git", ["-C", repo, "init"], { stdio: "ignore" });
    const dir = join(home, ".claude/projects", repo.replace(/[/.]/g, "-"));
    await mkdir(dir, { recursive: true });
    const file = join(dir, "00000000-0000-4000-8000-0000000000a1.jsonl");
    await writeFile(file, encoded([
      { ...claude("user", repo, "The first decision."), timestamp: "2026-11-20T10:00:00Z" },
      { ...claude("assistant", repo, [{ type: "text", text: "The complete first answer." }], "end_turn"), timestamp: "2026-11-20T10:01:00Z" },
      { ...claude("user", repo, "The second decision."), timestamp: "2026-11-20T10:02:00Z" },
      { ...claude("assistant", repo, [{ type: "text", text: "The complete second answer. ".repeat(3100) }], "end_turn"), timestamp: "2026-11-20T10:03:00Z" },
    ]));
    const input = { repoPath: repo, agents: ["claude_code" as const], since: "1970-01-01T00:00:00Z", conversationAgent: true };
    const batch = await collectKnowledgeConversations(input, { home });
    assert.equal(batch.more, true);
    assert.deepEqual(batch.turns.map(turn => turn.text), ["The first decision.", "The complete first answer."]);
    await assert.rejects(collectKnowledgeConversations({ ...input, positions: batch.positions }, { home }),
      { code: "knowledge_exchange_too_large" });
  } finally { await rm(home, { recursive: true, force: true }); }
});
