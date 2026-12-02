import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { collectKnowledgeConversations, createKnowledgeConversationsHandler, knowledgeT3ConversationCapability } from "./knowledge-conversations";
import { redactConversation } from "./knowledge-conversation-redaction";
import { readWatchConfiguration } from "../knowledge-watches-policy";
import type { StudioJob } from "../queue";
import type { StudioJobContext } from "../worker/handlers";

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

test("collects scoped Claude, Codex and immutable T3 turns and resumes after saved positions", async () => {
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
      INSERT INTO projection_projects VALUES('project','${repo}',NULL);
      INSERT INTO orchestration_v2_projection_threads VALUES
        ('thread','project',json_object('worktreePath','${worktree}'),NULL,'${later}'),
        ('unrelated','project',json_object('worktreePath','${repo}-other'),NULL,'${later}');
      INSERT INTO orchestration_v2_projection_runs VALUES ('run','completed','${later}');
      INSERT INTO orchestration_v2_projection_messages VALUES
        ('a','thread','run','user',0,'${now}','${now}',json_object('text','T3 owner: keep the original words.','createdBy','user')),
        ('b','thread','run','assistant',0,'${now}','${now}',json_object('text','DO_NOT_COLLECT_T3_PROGRESS')),
        ('c','thread','run','assistant',0,'${later}','${later}',json_object('text','T3 final: the update needs approval.')),
        ('d','thread',NULL,'assistant',1,'${later}','${later}',json_object('text','DO_NOT_COLLECT_T3_STREAMING')),
        ('e','unrelated','run','user',0,'${now}','${now}',json_object('text','DO_NOT_COLLECT_T3_WRONG_PROJECT','createdBy','user')),
        ('f','thread',NULL,'user',0,'${later}','${later}',json_object('text','DO_NOT_COLLECT_T3_AGENT_MESSAGE','createdBy','agent'));
    `);
    const args = { repoPath: repo, agents: ["claude_code", "codex", "t3_code"] as const, since };
    const batch = await collectKnowledgeConversations({ ...args, agents: [...args.agents] }, { home });
    assert.equal(await knowledgeT3ConversationCapability(home), "immutable_snapshot");
    assert.equal(batch.t3, "immutable_snapshot");
    assert.equal(batch.turns.length, 9);
    assert.deepEqual(new Set(batch.turns.map(turn => turn.agent)), new Set(args.agents));
    assert.match(JSON.stringify(batch.turns), /Requested commit: Save subject settings/);
    assert.match(JSON.stringify(batch.turns), /Requested file edit: lib\/feature.ts/);
    assert.doesNotMatch(JSON.stringify(batch.turns), /DO_NOT_COLLECT|incomplete|planted-value|\.env\.local/);
    assert.equal(batch.redactions, 1);

    // Codex moves archived files across directories without changing their identity.
    await rename(codexFile, join(dirname(archivedFile), codexFile.split("/").pop()!));
    await appendFile(claudeFile, "\n");
    sql(t3File, `INSERT INTO orchestration_v2_projection_messages VALUES
      ('g','thread',NULL,'user',0,'${later}','${later}',json_object('text','New T3 owner turn','createdBy','user'));`);
    const next = await collectKnowledgeConversations({ ...args, agents: [...args.agents], positions: batch.positions }, { home });
    assert.deepEqual(next.turns.map(turn => turn.text), ["Claude incomplete until the newline", "New T3 owner turn"]);
    const done = await collectKnowledgeConversations({ ...args, agents: [...args.agents], positions: { ...batch.positions, ...next.positions } }, { home });
    assert.equal(done.turns.length, 0);

    const bigTurn = "Owner explains approved workflow ".repeat(120);
    await appendFile(claudeFile, encoded(Array.from({ length: 30 }, () => claude("user", worktree, bigTurn))));
    const limited = await collectKnowledgeConversations({ ...args, agents: ["claude_code"], positions: { ...batch.positions, ...next.positions } }, { home });
    assert.equal(limited.more, true);
    assert.ok(limited.turns.length >= 1 && limited.turns.length < 30);
    assert.ok(Buffer.byteLength(JSON.stringify(limited)) < 28_000);
    const continued = await collectKnowledgeConversations({ ...args, agents: ["claude_code"], positions: { ...batch.positions, ...next.positions, ...limited.positions } }, { home });
    assert.ok(continued.turns.length > 0);

    const handler = createKnowledgeConversationsHandler({ enabled: () => true, repositories: () => [repo] });
    await assert.rejects(() => handler({ payload: { repoPath: worktree, agents: ["codex"], backfillDays: 30, since } } as StudioJob,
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
    const turns = (count: number, day: string) => Array.from({ length: count }, (_, i) => ({
      ...claude("user", repo, `Owner decision ${day} number ${i}`), timestamp: `2026-${day}T10:${String(i).padStart(2, "0")}:00.000Z`,
    }));
    const oldFile = join(dir, "00000000-0000-4000-8000-0000000000a1.jsonl");
    const newFile = join(dir, "00000000-0000-4000-8000-0000000000a2.jsonl");
    await writeFile(oldFile, encoded(turns(30, "01-05")));
    await writeFile(newFile, encoded(turns(30, "11-20")));
    const { utimes } = await import("node:fs/promises");
    await utimes(oldFile, new Date("2026-01-06"), new Date("2026-01-06"));
    await utimes(newFile, new Date("2026-11-21"), new Date("2026-11-21"));
    const epoch = "1970-01-01T00:00:00.000Z";
    const first = await collectKnowledgeConversations({ repoPath: repo, agents: ["claude_code"], since: epoch }, { home });
    assert.equal(first.turns.length, 40);
    assert.match(first.turns[0].text, /01-05 number 0/);
    assert.deepEqual(first.progress, { read: 40, total: 60 });
    assert.equal(first.more, true);
    const second = await collectKnowledgeConversations({ repoPath: repo, agents: ["claude_code"], since: epoch, positions: first.positions, progress: first.progress }, { home });
    assert.equal(second.turns.length, 20);
    assert.equal(second.progress?.read, 60);
    assert.equal(second.progress?.complete, true);
    const quick = await collectKnowledgeConversations({ repoPath: repo, agents: ["claude_code"], since: epoch, quickTest: true }, { home });
    assert.ok(quick.turns.length <= 20 && quick.turns.length > 0);
    assert.match(quick.turns.at(-1)!.text, /11-20 number 29/);
    assert.deepEqual(quick.positions, {});
    assert.equal(quick.more, false);
    assert.equal(quick.progress, undefined);
  } finally { await rm(home, { recursive: true, force: true }); }
});
