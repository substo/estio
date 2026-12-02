import { codeRef } from "../knowledge-code-policy";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, normalize, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { conversationPositions, conversationProgress, conversationResult, conversationSince, QUICK_TEST_TURNS, type ConversationAgent, type ConversationBatch, type ConversationProgress, type ConversationTurn } from "../knowledge-conversations-policy";
import { configuredKnowledgeRepositories } from "../knowledge-watches-repository";
import { readConversationTarget } from "../knowledge-watches-policy";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { conversationFilePath, redactConversation } from "./knowledge-conversation-redaction";

const run = promisify(execFile);
const digest = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);
const MAX_LINE = 512 * 1024;
const MAX_TURN_BYTES = 13_000;
const MAX_SCAN_BYTES = 48 * 1024 * 1024;
const MAX_COUNT_BYTES = 256 * 1024 * 1024;
const MAX_COUNT_MS = 10_000;
const sessionFile = /^(?:rollout-[\dT:-]+-)?[a-f0-9-]{36}\.jsonl$/i;
const iso = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

type Json = Record<string, unknown>;
const object = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
function parse(line: string | null): Json {
  try { return object(line && JSON.parse(line)); } catch { return {}; }
}

const transcriptText = (content: unknown, types: string[]) => typeof content === "string" ? content
  : Array.isArray(content) ? content.map(object).filter(part => types.includes(String(part.type)) && typeof part.text === "string")
    .map(part => part.text).join("\n") : "";

function commitSummary(command: unknown) {
  if (typeof command !== "string") return "";
  const match = command.match(/^git commit -m (?:'([^'\r\n]{1,250})'|"([^"\r\n`$]{1,250})")$/);
  return match ? `Requested commit: ${match[1] ?? match[2]}` : "";
}

function claudeSummary(content: unknown, cwd: string) {
  if (!Array.isArray(content)) return "";
  return content.map(object).filter(part => part.type === "tool_use").slice(0, 8).map(part => {
    const input = object(part.input);
    if (part.name === "Bash") return commitSummary(input.command);
    if (!["Edit", "Write", "MultiEdit"].includes(String(part.name)) || typeof input.file_path !== "string") return "";
    const path = conversationFilePath(isAbsolute(input.file_path) ? relative(cwd, input.file_path) : input.file_path);
    return path ? `Requested file edit: ${path}` : "";
  }).filter(Boolean).join("\n");
}

type RawTurn = Pick<ConversationTurn, "timestamp" | "role" | "text" | "branch">;
function readTurn(agent: "claude_code" | "codex", row: Json, matches: (cwd: unknown) => boolean): RawTurn | null {
  const timestamp = iso(row.timestamp);
  if (!timestamp) return null;
  if (agent === "claude_code") {
    const branch = codeRef.safeParse(row.gitBranch).data;
    if (!matches(row.cwd) || row.isSidechain || row.isMeta || row.isSynthetic || row.isCompactSummary) return null;
    const message = object(row.message);
    if (row.type === "user" && message.role === "user") {
      const blocks = message.content;
      if (Array.isArray(blocks) && blocks.some(block => object(block).type === "tool_result")) return null;
      return { timestamp, ...(branch ? { branch } : {}), role: "user", text: transcriptText(blocks, ["text"]) };
    }
    if (row.type !== "assistant" || message.role !== "assistant") return null;
    if (message.stop_reason === "end_turn") return { timestamp, ...(branch ? { branch } : {}), role: "assistant", text: transcriptText(message.content, ["text"]) };
    return { timestamp, ...(branch ? { branch } : {}), role: "tool", text: claudeSummary(message.content, String(row.cwd)) };
  }
  if (row.type !== "response_item") return null;
  const item = object(row.payload);
  if (item.type === "custom_tool_call" && item.name === "apply_patch" && typeof item.input === "string") {
    const paths = [...item.input.matchAll(/^\*\*\* (?:Add|Update|Delete|Move to)(?: File)?: (.+)$/gm)]
      .slice(0, 8).map(match => conversationFilePath(match[1])).filter(Boolean);
    return { timestamp, role: "tool", text: paths.map(path => `Requested file edit: ${path}`).join("\n") };
  }
  if (item.type === "function_call" && item.name === "exec_command") {
    return { timestamp, role: "tool", text: commitSummary(parse(typeof item.arguments === "string" ? item.arguments : null).cmd) };
  }
  if (item.type !== "message") return null;
  if (item.role === "user") {
    const text = transcriptText(item.content, ["input_text"]);
    if (/^\s*(?:# AGENTS\.md instructions|<environment_context>|<subagent_notification>)/i.test(text)) {
      // Codex can combine the repository context and a real request in the first user item.
      const request = text.match(/<user_request>\s*([\s\S]*?)\s*<\/user_request>/i);
      return request ? { timestamp, role: "user", text: request[1] } : null;
    }
    return { timestamp, role: "user", text };
  }
  return item.role === "assistant" && item.phase === "final_answer"
    ? { timestamp, role: "assistant", text: transcriptText(item.content, ["output_text"]) } : null;
}

async function dirs(root: string) {
  return readdir(root, { withFileTypes: true }).catch(() => []);
}

async function sessionFiles(root: string) {
  if (await realpath(root).catch(() => null) !== root) return [];
  return (await dirs(root)).filter(entry => entry.isFile() && sessionFile.test(entry.name)).map(entry => join(root, entry.name));
}

// Only Git-registered worktrees are eligible. A name match under ~/.t3 is insufficient.
async function checkoutPaths(root: string, signal?: AbortSignal) {
  const git = (args: string[]) => run("/usr/bin/git", ["--no-pager", ...args], {
    cwd: root, signal, encoding: "utf8", timeout: 5000, maxBuffer: 256_000,
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" } as unknown as NodeJS.ProcessEnv,
  });
  const top = (await git(["rev-parse", "--show-toplevel"])).stdout.trim();
  if (top !== root) throw new StudioJobError("knowledge_conversations_unavailable", "Use the allowlisted Git checkout root.", false);
  return [...new Set([root, ...(await git(["worktree", "list", "--porcelain", "-z"])).stdout.split("\0")
    .filter(field => field.startsWith("worktree ")).map(field => field.slice(9))])];
}

async function* lines(file: Awaited<ReturnType<typeof open>>, from: number, size: number) {
  let offset = from;
  let pieces: Buffer[] = [];
  let length = 0;
  while (offset < size) {
    const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, size - offset));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
    if (!bytesRead) break;
    let start = 0;
    while (start < bytesRead) {
      const newline = buffer.subarray(0, bytesRead).indexOf(10, start);
      const end = newline < 0 ? bytesRead : newline;
      length += end - start;
      if (length <= MAX_LINE) pieces.push(buffer.subarray(start, end));
      if (newline < 0) break;
      yield { next: offset + end + 1, line: length <= MAX_LINE ? Buffer.concat(pieces, length).toString("utf8") : null };
      pieces = [];
      length = 0;
      start = end + 1;
    }
    offset += bytesRead;
  }
}

const T3_DB = ".t3/userdata/statev2.sqlite";
/** Reads T3 Code's live database read-only, including its write-ahead log. An immutable open is only the fallback when the live open fails. */
async function t3Query(path: string, sql: string, signal?: AbortSignal) {
  const attempt = (search: string) => {
    const uri = pathToFileURL(path);
    uri.search = search;
    return run("/usr/bin/sqlite3", ["-readonly", "-json", uri.href, sql], {
      signal, timeout: 8000, maxBuffer: 4_000_000, encoding: "utf8",
    }).then(({ stdout }) => (stdout ? JSON.parse(stdout) : []) as Json[]);
  };
  try { return await attempt("mode=ro"); } catch (error) {
    signal?.throwIfAborted();
    if (/no such (?:table|column)|syntax error/i.test(String((error as { stderr?: string }).stderr ?? error))) throw error;
    return attempt("mode=ro&immutable=1");
  }
}
const sqlString = (value: string) => "'" + value.replaceAll("'", "''") + "'";

// Message IDs can be long and contain punctuation, so the cursor orders ties by the message's rowid instead.
/** The tables and columns the collector needs. A zero-row query proves the schema without reading content. */
const T3_SCHEMA_PROBE = `SELECT t.thread_id,t.payload_json,t.deleted_at,p.workspace_root,m.updated_at,m.payload_json,m.streaming,m.role,m.run_id,
  r.completed_at,r.status FROM orchestration_v2_projection_threads t JOIN projection_projects p USING(project_id)
  JOIN orchestration_v2_projection_messages m USING(thread_id) LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id LIMIT 0`;

export async function knowledgeT3ConversationCapability(home = homedir()): Promise<ConversationBatch["t3"]> {
  try {
    await t3Query(join(home, T3_DB), T3_SCHEMA_PROBE);
    return "readable";
  } catch { return "unavailable"; }
}

export const T3_LABELS = {
  childBrief: "[Sub-agent task brief from the orchestrating agent] ",
  childResult: "[Sub-agent result] ",
  agentBrief: "[Task brief from the orchestrating agent] ",
} as const;

interface T3Thread { id: string; root: string | null; worktree: string | null; branch: string | null; parent: string | null }
const text = (value: unknown) => typeof value === "string" && value ? value : null;

async function t3Threads(path: string, since: string, signal?: AbortSignal): Promise<T3Thread[]> {
  const rows = await t3Query(path, `SELECT t.thread_id AS id,p.workspace_root AS root,json_extract(t.payload_json,'$.worktreePath') AS worktree,json_extract(t.payload_json,'$.branch') AS branch,
      json_extract(t.payload_json,'$.lineage.parentThreadId') AS parent
    FROM orchestration_v2_projection_threads t JOIN projection_projects p USING(project_id)
    WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND t.updated_at>=${sqlString(since)} ORDER BY t.updated_at,t.thread_id`, signal);
  return rows.flatMap(row => text(row.id) ? [{ id: String(row.id), root: text(row.root), worktree: text(row.worktree), branch: codeRef.safeParse(row.branch).data ?? null, parent: text(row.parent) }] : []);
}

/** A thread belongs to the project through its working tree, its Git-registered worktree, its T3 project root, or a T3 worktree folder named for the project. */
function t3Belongs(thread: T3Thread, matches: (cwd: unknown) => boolean, repoPath: string, home: string) {
  if (matches(thread.worktree) || matches(thread.root)) return true;
  const base = join(home, ".t3/worktrees", basename(repoPath)) + "/";
  return !!thread.worktree && isAbsolute(thread.worktree) && normalize(thread.worktree).startsWith(base);
}

interface T3Row { turn: RawTurn; position: string }
async function t3Rows(path: string, thread: T3Thread, since: string, cursor: string | null, limit: number, signal?: AbortSignal): Promise<T3Row[] | null> {
  const owner = `m.role='user' AND json_extract(m.payload_json,'$.createdBy')='user' AND json_type(m.payload_json,'$.notification') IS NULL
      AND json_type(m.payload_json,'$.delegatedCompletion') IS NULL AND json_type(m.payload_json,'$.senderThreadId') IS NULL
      AND json_type(m.payload_json,'$.scheduledTaskId') IS NULL`;
  // The first message of an agent-launched or delegated thread is the brief another agent wrote. It is context, never the owner's voice.
  const brief = `m.role='user' AND json_extract(m.payload_json,'$.createdBy')<>'user' AND json_type(m.payload_json,'$.notification') IS NULL
      AND json_type(m.payload_json,'$.delegatedCompletion') IS NULL AND json_type(m.payload_json,'$.scheduledTaskId') IS NULL
      AND json_type(m.payload_json,'$.workflowScript') IS NULL AND m.message_id=(SELECT f.message_id FROM orchestration_v2_projection_messages f
        WHERE f.thread_id=m.thread_id AND f.role='user' ORDER BY f.created_at,f.rowid LIMIT 1)`;
  const rows = await t3Query(path, `
    SELECT * FROM (SELECT m.message_id AS id,m.role,m.created_at AS timestamp,
        CASE WHEN ${brief} THEN 1 ELSE 0 END AS brief,
        max(m.updated_at,coalesce(r.completed_at,m.updated_at))||'|'||printf('%012d',m.rowid) AS position,
        substr(json_extract(m.payload_json,'$.text'),1,65536) AS text
      FROM orchestration_v2_projection_messages m
      LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id
      WHERE m.thread_id=${sqlString(thread.id)} AND m.streaming=0 AND m.created_at>=${sqlString(since)}
        AND (${owner} OR ${brief}
          OR m.role='assistant' AND r.status='completed' AND r.completed_at IS NOT NULL AND m.message_id=(
            SELECT f.message_id FROM orchestration_v2_projection_messages f
            WHERE f.run_id=m.run_id AND f.role='assistant' AND f.streaming=0
            ORDER BY f.created_at DESC,f.rowid DESC LIMIT 1)))
    ${cursor ? `WHERE position>${sqlString(cursor)} ORDER BY position LIMIT ${limit}` : `ORDER BY position DESC LIMIT ${limit}`}`, signal);
  const result: T3Row[] = [];
  for (const row of rows) {
    const timestamp = iso(row.timestamp);
    if (!timestamp || typeof row.position !== "string" || typeof row.text !== "string") continue;
    if (!conversationPositions.safeParse({ [digest("probe")]: row.position }).success) return null;
    const isBrief = row.brief === 1;
    const label = isBrief ? (thread.parent ? T3_LABELS.childBrief : T3_LABELS.agentBrief)
      : row.role === "assistant" && thread.parent ? T3_LABELS.childResult : "";
    result.push({ position: row.position, turn: { timestamp, ...(thread.branch ? { branch: thread.branch } : {}), role: row.role === "user" && !isBrief ? "user" : "assistant", text: label + row.text } });
  }
  return result;
}

async function collectT3(home: string, repoPath: string, since: string, matches: (cwd: unknown) => boolean,
  positions: ConversationBatch["positions"], batch: ConversationBatch, accept: (agent: ConversationAgent, id: string, turn: RawTurn) => boolean,
  signal?: AbortSignal) {
  const path = join(home, T3_DB);
  try {
    if (await realpath(path) !== path) throw new Error("Unrecognized T3 database path");
    const threads = await t3Threads(path, since, signal);
    batch.t3 = "readable";
    for (const thread of threads) {
      signal?.throwIfAborted();
      if (!t3Belongs(thread, matches, repoPath, home)) continue;
      const id = digest(`t3:${thread.id}`);
      const cursor = typeof positions[id] === "string" ? positions[id] : `${since}|`;
      const rows = await t3Rows(path, thread, since, cursor, 41, signal);
      if (!rows) { batch.t3 = "unavailable"; return; }
      for (const { turn, position } of rows) {
        if (!accept("t3_code", id, turn)) return;
        batch.positions[id] = position;
        if (Object.keys(batch.positions).length >= 100) { batch.more = true; return; }
      }
    }
  } catch {
    signal?.throwIfAborted();
    batch.t3 = "unavailable";
  }
}

/** The newest matching T3 thread's last turns for Quick test. */
async function newestT3Turns(home: string, repoPath: string, since: string, matches: (cwd: unknown) => boolean, signal?: AbortSignal) {
  const path = join(home, T3_DB);
  if (await realpath(path).catch(() => null) !== path) return { status: "unavailable" as const, turns: null };
  try {
    const threads = (await t3Threads(path, since, signal)).reverse().filter(thread => t3Belongs(thread, matches, repoPath, home));
    for (const thread of threads.slice(0, 25)) {
      const rows = await t3Rows(path, thread, since, null, QUICK_TEST_TURNS, signal);
      if (!rows) return { status: "unavailable" as const, turns: null };
      if (rows.length) return { status: "readable" as const, turns: { id: digest(`t3:${thread.id}:quick`), turns: rows.map(row => row.turn).reverse() } };
    }
    return { status: "readable" as const, turns: null };
  } catch { signal?.throwIfAborted(); return { status: "unavailable" as const, turns: null }; }
}

/** Turns of one transcript file in order, or null when it is not a readable transcript for this project. */
async function readFileTurns(path: string, agent: "claude_code" | "codex", matches: (cwd: unknown) => boolean, since: string, signal?: AbortSignal) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  if (!file) return null;
  try {
    const info = await file.stat();
    let branch: string | undefined;
    if (agent === "codex") {
      const first = await lines(file, 0, Math.min(info.size, MAX_LINE)).next();
      const header = parse(first.value?.line ?? null);
      if (header.type !== "session_meta" || !matches(object(header.payload).cwd)) return null;
      branch = codeRef.safeParse(object(object(header.payload).git).branch).data;
    }
    const turns: RawTurn[] = [];
    for await (const { line } of lines(file, 0, Math.min(info.size, MAX_SCAN_BYTES))) {
      signal?.throwIfAborted();
      const turn = readTurn(agent, parse(line), matches);
      if (turn && turn.timestamp >= since) turns.push(branch ? { ...turn, branch } : turn);
    }
    return turns;
  } finally { await file.close(); }
}

/** Count readable turns once at backfill start. Bounded in bytes and time, so a very large history reports an estimate. */
async function countTurns(files: Array<{ path: string; agent: "claude_code" | "codex" }>, matches: (cwd: unknown) => boolean, since: string, signal?: AbortSignal) {
  const until = Date.now() + MAX_COUNT_MS;
  let total = 0, scanned = 0, estimated = false;
  for (const { path, agent } of files) {
    signal?.throwIfAborted();
    const size = (await stat(path).catch(() => null))?.size ?? 0;
    if (scanned + size > MAX_COUNT_BYTES || Date.now() > until) { estimated = true; break; }
    scanned += size;
    total += (await readFileTurns(path, agent, matches, since, signal))?.filter(turn => turn.text).length ?? 0;
  }
  return { total, estimated };
}

export async function collectKnowledgeConversations(input: {
  repoPath: string; agents: ConversationAgent[]; since: string; positions?: ConversationBatch["positions"];
  /** Read the newest conversation's last turns only. Positions are neither used nor returned. */
  quickTest?: boolean;
  /** Cumulative backfill progress from earlier runs. Absent when the backfill starts. */
  progress?: ConversationProgress | null;
}, options: { home?: string; signal?: AbortSignal } = {}): Promise<ConversationBatch> {
  const home = await realpath(options.home ?? homedir());
  const { signal } = options;
  const since = new Date(input.since).toISOString();
  const positions = conversationPositions.parse(input.positions ?? {});
  const roots = await checkoutPaths(input.repoPath, signal);
  const matches = (cwd: unknown) => typeof cwd === "string" && isAbsolute(cwd) && (() => {
    const path = normalize(cwd);
    return roots.some(root => path === root || path.startsWith(root + "/"));
  })();
  const batch: ConversationBatch = { turns: [], positions: {}, more: false, redactions: 0 };
  let bytes = 0;
  let scanned = 0;
  let consumed = 0;
  const accept = (agent: ConversationAgent, id: string, turn: RawTurn) => {
    if (turn.timestamp < since || !turn.text) return true;
    const clean = redactConversation(turn.text);
    const text = [...clean.text].slice(0, 2000).join("").slice(0, 4000);
    if (!text || !text.replaceAll("[redacted]", "").trim()) {
      batch.redactions += clean.redactions;
      consumed++;
      return true;
    }
    const entry = { ...turn, text, agent, conversation: id };
    const size = Buffer.byteLength(JSON.stringify(entry));
    if (batch.turns.length >= 40 || bytes + size > MAX_TURN_BYTES) { batch.more = true; return false; }
    batch.redactions += clean.redactions;
    batch.turns.push(entry);
    bytes += size;
    consumed++;
    return true;
  };

  const files = new Map<string, { path: string; agent: "claude_code" | "codex"; updated: number }>();
  async function add(paths: string[], agent: "claude_code" | "codex") {
    for (const path of paths) {
      signal?.throwIfAborted();
      const info = await stat(path).catch(() => null);
      if (info?.isFile() && info.mtimeMs >= Date.parse(since)) files.set(path, { path, agent, updated: info.mtimeMs });
    }
  }
  if (input.agents.includes("claude_code")) {
    for (const root of roots) await add(await sessionFiles(join(home, ".claude/projects", root.replace(/[/.]/g, "-"))), "claude_code");
  }
  if (input.agents.includes("codex")) {
    const active = join(home, ".codex/sessions");
      for (const year of (await dirs(active)).filter(entry => entry.isDirectory() && /^\d{4}$/.test(entry.name))) {
      for (const month of (await dirs(join(active, year.name))).filter(entry => entry.isDirectory() && /^\d{2}$/.test(entry.name))) {
        const parent = join(active, year.name, month.name);
        for (const day of (await dirs(parent)).filter(entry => entry.isDirectory() && /^\d{2}$/.test(entry.name))) {
          // Older active sessions may still receive new turns.
          await add(await sessionFiles(join(parent, day.name)), "codex");
        }
      }
    }
    await add(await sessionFiles(join(home, ".codex/archived_sessions")), "codex");
  }

  if (input.quickTest) {
    let chosen: { id: string; agent: ConversationAgent; turns: RawTurn[] } | null = null;
    for (const { path, agent } of [...files.values()].sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path))) {
      signal?.throwIfAborted();
      const turns = await readFileTurns(path, agent, matches, since, signal);
      if (!turns) continue;
      const recent = turns.filter(turn => turn.text).slice(-QUICK_TEST_TURNS);
      if (!recent.length) continue;
      chosen = { id: digest(`${agent}:${basename(path)}:quick`), agent, turns: recent };
      break;
    }
    if (input.agents.includes("t3_code")) {
      const t3 = await newestT3Turns(home, input.repoPath, since, matches, signal);
      batch.t3 = t3.status;
      const latest = (turns: RawTurn[]) => turns.reduce((max, turn) => turn.timestamp > max ? turn.timestamp : max, "");
      if (t3.turns && (!chosen || latest(t3.turns.turns) > latest(chosen.turns))) chosen = { id: t3.turns.id, agent: "t3_code", turns: t3.turns.turns };
    }
    if (chosen) {
      // Newest first, so the byte cap drops the oldest turns of the conversation, not the latest.
      for (const turn of [...chosen.turns].reverse()) if (!accept(chosen.agent, chosen.id, turn)) break;
      batch.turns.reverse();
    }
    return conversationResult.parse({ ...batch, positions: {}, more: false });
  }
  const startProgress = !input.progress?.complete && !Object.keys(positions).length && !input.progress;
  const countedTotal = startProgress ? await countTurns([...files.values()], matches, since, signal) : null;

  for (const { path, agent } of [...files.values()].sort((a, b) => a.updated - b.updated || a.path.localeCompare(b.path))) {
    signal?.throwIfAborted();
    if (Object.keys(batch.positions).length >= 100 || scanned >= MAX_SCAN_BYTES) { batch.more = true; break; }
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
    if (!file) continue;
    try {
      const info = await file.stat();
      const id = digest(`${agent}:${basename(path)}:${info.birthtimeMs}`);
      let branch: string | undefined;
      if (agent === "codex") {
        const first = await lines(file, 0, Math.min(info.size, MAX_LINE)).next();
        const header = parse(first.value?.line ?? null);
        if (header.type !== "session_meta" || !matches(object(header.payload).cwd)) continue;
        branch = codeRef.safeParse(object(object(header.payload).git).branch).data;
      }
      const saved = batch.positions[id] ?? positions[id];
      let offset = typeof saved === "number" && saved <= info.size ? saved : 0;
      for await (const { line, next } of lines(file, offset, info.size)) {
        signal?.throwIfAborted();
        const turn = readTurn(agent, parse(line), matches);
        if (turn && !accept(agent, id, branch ? { ...turn, branch } : turn)) break;
        scanned += next - offset;
        offset = next;
        batch.positions[id] = next;
        if (scanned >= MAX_SCAN_BYTES && next < info.size) { batch.more = true; break; }
      }
      if (batch.more) break;
    } finally { await file.close(); }
  }
  if (input.agents.includes("t3_code") && !batch.more) await collectT3(home, input.repoPath, since, matches, positions, batch, accept, signal);
  else if (input.agents.includes("t3_code")) batch.t3 = await knowledgeT3ConversationCapability(home);
  // Progress counts turns read, oldest first. The total is counted once when the backfill starts and refined if reading passes it.
  if (!input.progress?.complete && (input.progress || countedTotal)) {
    const previous = input.progress ?? { read: 0, total: countedTotal!.total, estimated: countedTotal!.estimated };
    const read = previous.read + consumed;
    batch.progress = conversationProgress.parse({ read, total: Math.max(previous.total, read), ...(previous.estimated || input.agents.includes("t3_code") ? { estimated: true } : {}),
      ...(batch.more ? {} : { complete: true }) });
  }
  return conversationResult.parse(batch);
}

export function createKnowledgeConversationsHandler(deps: { enabled: () => boolean; repositories?: () => string[] }): StudioJobHandler {
  return async (job, { signal }) => {
    const target = readConversationTarget(job.payload);
    const unavailable = () => new StudioJobError("knowledge_conversations_unavailable", "Allow this checkout in the authorizing Mac’s Studio repository configuration.", false);
    if (!deps.enabled()) throw unavailable();
    const approved = await Promise.all((deps.repositories ?? configuredKnowledgeRepositories)().map(path => realpath(path).catch(() => null)));
    const root = await realpath(target.repoPath).catch(() => null);
    if (!root || !approved.includes(root)) throw unavailable();
    const since = iso(job.payload.since);
    if (!since) throw unavailable();
    const progress = conversationProgress.safeParse(job.payload.progress);
    return collectKnowledgeConversations({ ...target, repoPath: root, since, positions: conversationPositions.parse(job.payload.positions ?? {}),
      quickTest: job.payload.quickTest === true, progress: progress.success ? progress.data : null }, { signal });
  };
}
