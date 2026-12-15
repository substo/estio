import type { ConversationRecovery } from "./knowledge-conversation-recovery";
import type { ProjectSourcePolicy } from "../knowledge-agent/project-policy";
import { codeRef } from "../knowledge-code-policy";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { conversationPositions, conversationThreadMatches, conversationProgress, conversationResult, type ConversationAgent, type ConversationBatch, type ConversationProgress, type ConversationTurn } from "../knowledge-conversations-policy";
import { configuredKnowledgeRepositories } from "../knowledge-watches-repository";
import { readConversationTarget } from "../knowledge-watches-policy";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { conversationFilePath } from "./knowledge-conversation-redaction";
import { ExchangeBuilder, MAX_BATCH_BYTES, MAX_BATCH_TURNS, MAX_RECORD_TURNS, RECORD_BUDGET_BYTES, TURN_OVERHEAD_BYTES, type Exchange, type RawTurn } from "./knowledge-conversation-exchanges";
import { redactConversation, redactEvidenceSecrets } from "./knowledge-conversation-redaction";
import { ExchangeShaper, isTaskOrder } from "./knowledge-conversation-shaping";
import { threadBranchFiles } from "./knowledge-conversation-branches";
import { conversationLearningScope, exchangeHead, normalizeConversationReference, relevantExchange, THREAD_EXCHANGES_PER_BATCH, type ConversationLearningScope } from "../knowledge-conversation-learning-policy";
import { createCodeGit } from "./knowledge-code";

const run = promisify(execFile);
export const conversationOwnerCount = (exchanges: Exchange<string | number>[]) => exchanges.reduce((count, exchange) => count + exchange.turns.filter(turn => turn.role === "user").length, 0);
const digest = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);
const MAX_LINE = 512 * 1024;
const MAX_SCAN_BYTES = 48 * 1024 * 1024;
const MAX_COUNT_BYTES = 256 * 1024 * 1024;
const MAX_COUNT_MS = 10_000;
const SESSION_ID = /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.jsonl$/i;
const sessionId = (path: string) => path.match(SESSION_ID)?.[1].toLowerCase() ?? null;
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
    if (/^\s*\[T3 Code: the agent in T3 thread [^\r\n]+ sent this message, not the user\.\]/i.test(text)) {
      return { timestamp, role: "assistant", text };
    }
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
async function t3Query(path: string, sql: string, signal?: AbortSignal, liveOnly = false) {
  const attempt = (search: string) => {
    const uri = pathToFileURL(path);
    uri.search = search;
    return run("/usr/bin/sqlite3", ["-readonly", "-json", uri.href, sql], {
      signal, timeout: 8000, maxBuffer: 96_000_000, encoding: "utf8",
    }).then(({ stdout }) => (stdout ? JSON.parse(stdout) : []) as Json[]);
  };
  try { return await attempt("mode=ro"); } catch (error) {
    signal?.throwIfAborted();
    if (liveOnly || /no such (?:table|column)|syntax error/i.test(String((error as { stderr?: string }).stderr ?? error))) throw error;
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

interface T3Thread { id: string; root: string | null; worktree: string | null; branch: string | null; parent: string | null; title: string | null; started: number }
const text = (value: unknown) => typeof value === "string" && value ? value : null;

async function t3Threads(path: string, since: string, signal?: AbortSignal, resolveTitle = false): Promise<T3Thread[]> {
  const hasTitle = resolveTitle && (await t3Query(path, "PRAGMA table_info(orchestration_v2_projection_threads)", signal))
    .some(column => column.name === "title");
  const title = hasTitle ? "coalesce(t.title,json_extract(t.payload_json,'$.title'))" : "json_extract(t.payload_json,'$.title')";
  const rows = await t3Query(path, `SELECT t.thread_id AS id,p.workspace_root AS root,json_extract(t.payload_json,'$.worktreePath') AS worktree,json_extract(t.payload_json,'$.branch') AS branch,
      coalesce(json_extract(t.payload_json,'$.lineage.parentThreadId'),json_extract(t.payload_json,'$.parentThreadId')) AS parent,${title} AS title,
      coalesce(json_extract(t.payload_json,'$.createdAt'),t.updated_at) AS started
    FROM orchestration_v2_projection_threads t JOIN projection_projects p USING(project_id)
    WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND t.updated_at>=${sqlString(since)} ORDER BY t.updated_at,t.thread_id`, signal);
  return rows.flatMap(row => text(row.id) ? [{ id: String(row.id), root: text(row.root), worktree: text(row.worktree), branch: codeRef.safeParse(row.branch).data ?? null, parent: text(row.parent), title: text(row.title), started: Date.parse(String(row.started)) }] : []);
}

/** A thread belongs to the project through its working tree, its Git-registered worktree, its T3 project root, or a T3 worktree folder named for the project. */
function t3Belongs(thread: T3Thread, matches: (cwd: unknown) => boolean, repoPath: string, home: string) {
  if (matches(thread.worktree) || matches(thread.root)) return true;
  const base = join(home, ".t3/worktrees", basename(repoPath)) + "/";
  return !!thread.worktree && isAbsolute(thread.worktree) && normalize(thread.worktree).startsWith(base);
}

/**
 * T3 Code runs Claude Code and Codex underneath, and keeps the provider's session id as the thread's native id.
 * The same exchange is then also in ~/.claude/projects and ~/.codex/sessions. The T3 record is preferred (it has owner, brief and child-result labels),
 * so the provider session files it owns are skipped. Returns null when T3 cannot be read, in which case nothing is skipped.
 */
async function t3OwnedSessions(home: string, repoPath: string, since: string, matches: (cwd: unknown) => boolean, signal?: AbortSignal) {
  const path = join(home, T3_DB);
  try {
    if (await realpath(path) !== path) return null;
    const belonging = new Set((await t3Threads(path, since, signal)).filter(thread => t3Belongs(thread, matches, repoPath, home)).map(thread => thread.id));
    const rows = await t3Query(path, `SELECT p.thread_id AS id,json_extract(p.payload_json,'$.nativeThreadRef.nativeId') AS native
      FROM orchestration_v2_projection_provider_threads p JOIN orchestration_v2_projection_threads t USING(thread_id) WHERE t.deleted_at IS NULL`, signal);
    const owned = new Map<string, string>();
    for (const row of rows) {
      const id = typeof row.native === "string" ? row.native.match(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i)?.[0].toLowerCase() : null;
      if (id && belonging.has(String(row.id))) owned.set(id, String(row.id));
    }
    return owned;
  } catch { signal?.throwIfAborted(); return null; }
}

interface T3Row { turn: RawTurn; position: string }
async function t3Rows(path: string, thread: T3Thread, since: string, cursor: string | null, limit: number, signal?: AbortSignal, chronological = false): Promise<T3Row[] | null> {
  const owner = `m.role='user' AND json_extract(m.payload_json,'$.createdBy')='user' AND json_type(m.payload_json,'$.notification') IS NULL
      AND json_type(m.payload_json,'$.delegatedCompletion') IS NULL AND json_type(m.payload_json,'$.senderThreadId') IS NULL
      AND json_type(m.payload_json,'$.scheduledTaskId') IS NULL
      AND coalesce(json_extract(m.payload_json,'$.creationSource'),'')<>'server'`;
  // The first message of an agent-launched or delegated thread is the brief another agent wrote. It is context, never the owner's voice.
  const brief = `m.role='user' AND json_extract(m.payload_json,'$.createdBy')<>'user' AND json_type(m.payload_json,'$.notification') IS NULL
      AND json_type(m.payload_json,'$.delegatedCompletion') IS NULL AND json_type(m.payload_json,'$.scheduledTaskId') IS NULL
      AND json_type(m.payload_json,'$.workflowScript') IS NULL AND m.message_id=(SELECT f.message_id FROM orchestration_v2_projection_messages f
        WHERE f.thread_id=m.thread_id AND f.role='user' ORDER BY f.created_at,f.rowid LIMIT 1)`;
  const rows = await t3Query(path, `
    SELECT * FROM (SELECT m.message_id AS id,m.role,m.created_at AS timestamp,
        CASE WHEN ${brief} THEN 1 ELSE 0 END AS brief,
        ${chronological ? 'm.created_at' : 'max(m.updated_at,coalesce(r.completed_at,m.updated_at))'}||'|'||printf('%012d',m.rowid) AS position,
        json_extract(m.payload_json,'$.text') AS text
      FROM orchestration_v2_projection_messages m
      LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id
      WHERE m.thread_id=${sqlString(thread.id)} AND m.streaming=0 AND m.created_at>=${sqlString(since)}
        AND (${owner} OR ${brief}
          OR m.role='assistant' AND r.status='completed' AND r.completed_at IS NOT NULL AND m.message_id=(
            SELECT f.message_id FROM orchestration_v2_projection_messages f
            WHERE f.run_id=m.run_id AND f.role='assistant' AND f.streaming=0
            ORDER BY f.created_at DESC,f.rowid DESC LIMIT 1)))
    ${cursor ? `WHERE position>${sqlString(cursor)} ORDER BY position LIMIT ${limit}` : `ORDER BY position DESC LIMIT ${limit}`}`, signal, chronological);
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

/** The Mac stops reading a conversation at the end of an exchange. An unanswered owner message waits for its answer. */
async function t3Exchanges(path: string, thread: T3Thread, id: string, since: string, saved: string | null, signal: AbortSignal | undefined,
  place: (exchange: Exchange<string>) => boolean, touched: string[] = [], projectLoop = false) {
  const builder = new ExchangeBuilder<string>("t3_code", id, since);
  let cursor = saved ?? `${since}|`;
  let starting = true;
  for (;;) {
    const rows = await t3Rows(path, thread, since, cursor, 60, signal);
    if (!rows) return "unavailable" as const;
    for (const { turn, position } of rows) {
      const brief = turn.role === "assistant" && (turn.text.startsWith(T3_LABELS.agentBrief) || turn.text.startsWith(T3_LABELS.childBrief));
      const closed = builder.push(projectLoop && brief ? null : turn, cursor, position);
      cursor = position;
      if (closed && !place(closed)) return "full" as const;
      // Every exchange of a branch's thread carries the files the branch changed, so it can be linked to product areas without a model.
      if ((closed || starting) && touched.length) builder.push({ timestamp: turn.timestamp, role: "tool", text: `Touched files: ${touched.join(",")}` }, cursor, cursor);
      starting = false;
    }
    if (rows.length < 60) break;
  }
  const rest = builder.flush();
  return rest && !place(rest) ? "full" as const : "done" as const;
}

/** Edits recorded by the Claude Code or Codex session that T3 Code owns, carried onto the T3 thread before the duplicate session is skipped. */
async function carriedSessionEdits(home: string, repoPath: string, roots: string[], since: string, matches: (cwd: unknown) => boolean, signal?: AbortSignal) {
  const result = new Map<string, Set<string>>();
  const owned = await t3OwnedSessions(home, repoPath, since, matches, signal);
  if (!owned?.size) return result;
  const files = await projectSessionFiles({ repoPath, agents: ["claude_code", "codex", "t3_code"], since }, home, roots, matches, signal, true);
  for (const { path, agent, duplicate } of files.values()) {
    const thread = duplicate ? owned.get(sessionId(path) ?? "") : null;
    if (!thread) continue;
    const turns = await readFileTurns(path, agent, matches, since, signal);
    for (const turn of turns ?? []) if (turn.role === "tool") {
      const set = result.get(thread) ?? new Set<string>();
      for (const match of turn.text.matchAll(/^Requested file edit: (.+)$/gm)) set.add(match[1]);
      result.set(thread, set);
    }
  }
  return result;
}

async function collectT3(home: string, repoPath: string, since: string, matches: (cwd: unknown) => boolean,
  positions: ConversationBatch["positions"], batch: ConversationBatch, place: (agent: ConversationAgent, id: string, exchange: Exchange<string | number>) => boolean,
  signal?: AbortSignal, roots: string[] = []) {
  const path = join(home, T3_DB);
  try {
    if (await realpath(path) !== path) throw new Error("Unrecognized T3 database path");
    const threads = await t3Threads(path, since, signal);
    batch.t3 = "readable";
    const git = createCodeGit(repoPath, signal);
    const carried = await carriedSessionEdits(home, repoPath, roots, since, matches, signal).catch(() => new Map<string, Set<string>>());
    for (const thread of threads) {
      signal?.throwIfAborted();
      if (!t3Belongs(thread, matches, repoPath, home)) continue;
      const id = digest(`t3:${thread.id}`);
      const saved = typeof positions[id] === "string" ? positions[id] : null;
      const touched = [...new Set([...carried.get(thread.id) ?? [], ...await threadBranchFiles(git, thread.branch).catch(() => [])])].slice(0, 60);
      const outcome = await t3Exchanges(path, thread, id, since, saved, signal, exchange => place("t3_code", id, exchange), touched);
      if (outcome === "unavailable") { batch.t3 = "unavailable"; return; }
      if (outcome === "full") return;
    }
  } catch {
    signal?.throwIfAborted();
    batch.t3 = "unavailable";
  }
}

/** Rank recent T3 threads by substantive owner messages, with newest first for ties. */
export async function ownerHeavyT3Conversations(input: {
  repoPath: string; since: string; branchPrefix?: string; topic?: RegExp; limit?: number; home?: string; signal?: AbortSignal;
}) {
  const { repoPath, since, signal, branchPrefix } = input;
  const home = await realpath(input.home ?? homedir());
  const path = join(home, T3_DB);
  const empty = { status: "unavailable" as const, conversations: [] };
  if (await realpath(path).catch(() => null) !== path) return empty;
  try {
    const roots = await checkoutPaths(repoPath, signal);
    const matches = (cwd: unknown) => typeof cwd === "string" && roots.some(root => cwd === root || cwd.startsWith(root + "/"));
    const threads = (await t3Threads(path, since, signal)).reverse().filter(thread =>
      t3Belongs(thread, matches, repoPath, home) && (!branchPrefix || thread.branch?.startsWith(branchPrefix)) && (!input.topic || input.topic.test(thread.title ?? "")));
    const conversations = [];
    for (const thread of threads.slice(0, 60)) {
      const id = digest(`t3:${thread.id}`);
      const list: Exchange<string>[] = [];
      const outcome = await t3Exchanges(path, thread, id, since, null, signal, exchange => { list.push(exchange); return true; }, [], true);
      if (outcome === "unavailable") return empty;
      const ownerMessages = list.reduce((count, exchange) => count + exchange.turns.filter(turn => turn.role === "user").length, 0);
      if (ownerMessages) conversations.push({ id, list, ownerMessages, branch: thread.branch });
    }
    return { status: "readable" as const, conversations: conversations.sort((a, b) => b.ownerMessages - a.ownerMessages).slice(0, input.limit ?? 1) };
  } catch {
    signal?.throwIfAborted();
    return empty;
  }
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

/** Session files and T3-owned duplicates for one project. Claude Code and Codex sessions that T3 Code started are read once, through T3. */
async function projectSessionFiles(input: { repoPath: string; agents: ConversationAgent[]; since: string }, home: string, roots: string[],
  matches: (cwd: unknown) => boolean, signal?: AbortSignal, keepDuplicates = false) {
  const { since } = input;
  const files = new Map<string, { path: string; agent: "claude_code" | "codex"; updated: number; started: number; duplicate: boolean }>();
  const t3Owned = input.agents.includes("t3_code") ? await t3OwnedSessions(home, input.repoPath, since, matches, signal) : null;
  async function add(paths: string[], agent: "claude_code" | "codex") {
    for (const path of paths) {
      signal?.throwIfAborted();
      const session = sessionId(path);
      const duplicate = Boolean(session && t3Owned?.has(session));
      if (duplicate && !keepDuplicates) continue;
      const info = await stat(path).catch(() => null);
      if (info?.isFile() && info.mtimeMs >= Date.parse(since)) files.set(path, { path, agent, updated: info.mtimeMs, started: info.birthtimeMs, duplicate });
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
  return files;
}

type SessionFile = Awaited<ReturnType<typeof projectSessionFiles>> extends Map<string, infer File> ? File : never;

function referenceId(ref: string) {
  const id = ref.trim().replace(/^t3-thread:\/\/v1\//i, "");
  try { return decodeURIComponent(id); } catch { return id; }
}

async function codexSessionTitles(home: string) {
  const file = await open(join(home, ".codex/session_index.jsonl"), constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  const titles = new Map<string, string>();
  if (!file) return titles;
  try {
    const { size } = await file.stat();
    for await (const { line } of lines(file, Math.max(0, size - 4 * 1024 * 1024), size)) {
      const row = parse(line);
      if (typeof row.id === "string" && typeof row.thread_name === "string") titles.set(row.id.toLowerCase(), row.thread_name);
    }
  } finally { await file.close(); }
  return titles;
}

async function sessionIdentity({ path, agent }: SessionFile, matches: (cwd: unknown) => boolean, signal?: AbortSignal, readTitle = false) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  if (!file) return null;
  try {
    const info = await file.stat();
    const id = sessionId(path);
    let belongs = false;
    let title: string | null = null;
    // A Claude file is discovered under the checkout's project directory and still needs a matching cwd.
    // Look for its custom title in a bounded window at either end of the session.
    const windows = agent === "codex" ? [[0, Math.min(info.size, MAX_LINE)]]
      : [[0, Math.min(info.size, MAX_LINE)], ...(readTitle && info.size > MAX_LINE ? [[Math.max(MAX_LINE, info.size - MAX_LINE), info.size]] : [])];
    for (const [start, end] of windows) {
      for await (const { line } of lines(file, start, end)) {
        signal?.throwIfAborted();
        const row = parse(line);
        if (agent === "codex") {
          const meta = object(row.payload);
          if (row.type !== "session_meta" || !matches(meta.cwd)) return null;
          return { id, title: text(meta.title), size: info.size, cursorId: digest(`${agent}:${basename(path)}:${info.birthtimeMs}`) };
        }
        belongs ||= matches(row.cwd);
        if (row.type === "custom-title" && typeof row.customTitle === "string") title = row.customTitle;
        if (!readTitle && belongs) break;
      }
    }
    return belongs && id ? { id, title, size: info.size, cursorId: digest(`${agent}:${basename(path)}:${info.birthtimeMs}`) } : null;
  } finally { await file.close(); }
}

type OverviewProvider = ProjectSourcePolicy["conversationProviders"][number];
export interface ProjectConversationEntry {
  id: string;
  provider: OverviewProvider;
  title: string | null;
  updated: string;
  location: string;
  nativeId: string;
  cwd: string;
  stamp?: string;
  version?: string;
}

const inside = (path: string, dir: string) => path === dir || path.startsWith(dir + "/");
async function t3FileVersion(path: string) {
  const versions: string[] = [];
  for (const suffix of ["", "-wal"]) {
    const info = await lstat(path + suffix).catch(error => {
      if (suffix === "-wal" && error.code === "ENOENT") return null;
      throw error;
    });
    if (info && !info.isFile()) throw new Error("Unrecognized database");
    versions.push(info ? `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` : "");
  }
  return digest(versions.join("|"));
}
const projectHeaders = new Map<string, { stamp: string; entry: ProjectConversationEntry | null }>();
const metadataTitle = (value: unknown) => typeof value === "string"
  ? redactEvidenceSecrets(value).replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 180) || null : null;

/** Return local locators only. The project broker exposes a bounded, redacted projection. */
export async function indexProjectConversations(policy: ProjectSourcePolicy, check: () => Promise<void>, signal?: AbortSignal, home = homedir()) {
  const entries: ProjectConversationEntry[] = [];
  if (!policy.conversationRoots.length || !policy.conversationProviders.length) {
    return { entries, state: "not_configured" as const };
  }
  await check();
  const candidates: Array<{ provider: "codex" | "claude"; path: string; updated: number; birth: number; stamp: string }> = [];
  let limited = false;
  let unreadable = false;
  const seen = new Set<string>();
  let codexTitles: Map<string, string> | undefined;
  const t3NativeIds = new Set<string>();
  const branch = policy.ref.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/[^/]+\//, "");
  const cwdMatches = (cwd: unknown) => typeof cwd === "string" && isAbsolute(cwd) && normalize(cwd) === cwd && inside(cwd, policy.root)
    && !policy.exclude.some(path => inside(cwd, join(policy.root, path)));
  const branchMatches = (value: unknown) => value === branch || value === policy.ref;
  const stampOf = (info: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number; birthtimeMs: number }) =>
    `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}:${info.birthtimeMs}`;
  const maxSessions = 120;
  const maxDirectories = 360;
  let visited = 0;
  let filesSeen = 0;
  const recent = Date.now() - 180 * 24 * 3600_000;

  async function walk(path: string, provider: "codex" | "claude", depth: number) {
    signal?.throwIfAborted();
    if (depth > 4 || ++visited > maxDirectories || filesSeen >= 3000) { limited = true; return; }
    if (await realpath(path).catch(() => null) !== path) { unreadable = true; return; }
    const items = await readdir(path, { withFileTypes: true }).catch(() => { unreadable = true; return []; });
    items.sort((a, b) => b.name.localeCompare(a.name));
    for (const item of items) {
      if (filesSeen >= 3000) { limited = true; return; }
      const child = join(path, item.name);
      if (item.isDirectory()) await walk(child, provider, depth + 1);
      else if (item.isFile() && sessionFile.test(item.name) && !seen.has(child)) {
        seen.add(child);
        filesSeen++;
        const info = await lstat(child).catch(() => null);
        if (!info?.isFile()) { unreadable = true; continue; }
        if (info.mtimeMs >= recent) candidates.push({ provider, path: child, updated: info.mtimeMs, birth: info.birthtimeMs, stamp: stampOf(info) });
      }
    }
  }

  for (const location of policy.conversationRoots) {
    await check();
    const t3 = join(home, T3_DB);
    const claude = join(home, ".claude/projects", policy.root.replace(/[/.]/g, "-"));
    const codex = [join(home, ".codex/sessions"), join(home, ".codex/archived_sessions")];
    let matched = false;
    const titleIndex = join(home, ".codex", "session_index.jsonl");
    if (policy.conversationProviders.includes("codex") && (location === titleIndex || location === dirname(titleIndex))) {
      matched = true;
      if (!seen.has(titleIndex)) {
        seen.add(titleIndex);
        if (await realpath(titleIndex).catch(() => null) === titleIndex && (await lstat(titleIndex).catch(() => null))?.isFile()) {
          await check();
          codexTitles = await codexSessionTitles(home).catch(() => { unreadable = true; return undefined; });
        } else if (location === titleIndex) unreadable = true;
      }
    }
    if (policy.conversationProviders.includes("t3") && inside(t3, location) && inside(location, join(home, ".t3"))) {
      matched = true;
      if (!seen.has(t3)) {
        seen.add(t3);
        const identity = await lstat(t3).catch(() => null);
        const sameDatabase = async () => {
          const info = await lstat(t3).catch(() => null);
          return info?.isFile() && info.dev === identity?.dev && info.ino === identity?.ino && await realpath(t3).catch(() => null) === t3;
        };
        if (!await sameDatabase()) {
          unreadable = true;
        } else {
          try {
            for (const suffix of ["-wal", "-shm"]) {
              const ancillary = await lstat(t3 + suffix).catch(error => {
                if (error.code !== "ENOENT") throw error;
                return null;
              });
              if (ancillary && !ancillary.isFile()) throw new Error("Unrecognized database sidecar");
            }
            const columns = await t3Query(t3, "PRAGMA table_info(orchestration_v2_projection_threads)", signal, true);
            const title = columns.some(column => column.name === "title")
              ? "coalesce(t.title,json_extract(t.payload_json,'$.title'))" : "json_extract(t.payload_json,'$.title')";
            await check();
            if (!await sameDatabase()) throw new Error("Unrecognized database");
            const version = await t3FileVersion(t3);
            const rows = await t3Query(t3, `SELECT t.thread_id AS id, t.updated_at AS updated,
              coalesce(json_extract(t.payload_json,'$.worktreePath'),p.workspace_root) AS cwd,
              ${title} AS title, json_extract(t.payload_json,'$.branch') AS branch
              FROM orchestration_v2_projection_threads t JOIN projection_projects p USING(project_id)
              WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL
                AND coalesce(json_extract(t.payload_json,'$.worktreePath'),p.workspace_root)=${sqlString(policy.root)}
                AND t.updated_at>=${sqlString(new Date(recent).toISOString())}
              ORDER BY t.updated_at DESC,t.thread_id LIMIT ${maxSessions + 1}`, signal, true);
            if (!await sameDatabase() || version !== await t3FileVersion(t3)) throw new Error("Unrecognized database");
            limited ||= rows.length > maxSessions;
            for (const row of rows.slice(0, maxSessions)) {
              if (typeof row.id !== "string" || !branchMatches(row.branch) || !cwdMatches(row.cwd) || !iso(row.updated)) continue;
              entries.push({ provider: "t3", id: digest(`t3:${row.id}`), nativeId: row.id, location: t3, cwd: String(row.cwd),
                title: metadataTitle(row.title), updated: iso(row.updated)!, stamp: `${identity?.dev}:${identity?.ino}`, version });
            }
            const scopedIds = entries.filter(entry => entry.provider === "t3").map(entry => sqlString(entry.nativeId));
            if (scopedIds.length && policy.conversationProviders.some(provider => provider !== "t3")) {
              const tables = await t3Query(t3, "SELECT name FROM sqlite_master WHERE name='orchestration_v2_projection_provider_threads'", signal, true);
              if (tables.length) {
                await check();
                if (!await sameDatabase() || version !== await t3FileVersion(t3)) throw new Error("Unrecognized database");
                const owners = await t3Query(t3, `SELECT json_extract(payload_json,'$.nativeThreadRef.nativeId') AS native
                  FROM orchestration_v2_projection_provider_threads WHERE thread_id IN (${scopedIds.join(",")})`, signal, true);
                if (version !== await t3FileVersion(t3)) throw new Error("Unrecognized database");
                for (const owner of owners) {
                  const native = typeof owner.native === "string" ? sessionId(owner.native + ".jsonl") : null;
                  if (native) t3NativeIds.add(native);
                }
              }
            }
          } catch { signal?.throwIfAborted(); unreadable = true; }
        }
      }
    }
    const storages = [
      ...(policy.conversationProviders.includes("codex") ? codex.map(dir => ({ dir, provider: "codex" as const })) : []),
      ...(policy.conversationProviders.includes("claude") ? [{ dir: claude, provider: "claude" as const }] : []),
    ];
    for (const { dir, provider } of storages) {
      const storage = dirname(dir);
      if (!inside(location, dir) && !(inside(dir, location) && inside(location, storage))) continue;
      matched = true;
      const scope = inside(location, dir) ? location : dir;
      if (!seen.has(scope)) {
        seen.add(scope);
        const info = await lstat(scope).catch(() => null);
        if (info?.isDirectory()) await walk(scope, provider, 0);
        else if (sessionFile.test(basename(scope)) && info?.isFile()) {
          candidates.push({ provider, path: scope, updated: info.mtimeMs, birth: info.birthtimeMs, stamp: stampOf(info) });
        } else if (location === scope) unreadable = true;
      }
    }
    if (!matched) unreadable = true;
  }
  limited ||= candidates.length > maxSessions;
  const scopeKey = JSON.stringify([policy.root, policy.ref, policy.exclude]);
  for (const candidate of candidates.sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path)).slice(0, maxSessions)) {
    await check();
    const { provider, path, updated, birth, stamp } = candidate;
    const cacheKey = `${scopeKey}:${provider}:${path}`;
    const nativeId = sessionId(path);
    if (!nativeId || await realpath(path).catch(() => null) !== path) { unreadable = true; continue; }
    if (t3NativeIds.has(nativeId)) continue;
    const cached = projectHeaders.get(cacheKey);
    if (cached?.stamp === stamp) {
      if (cached.entry && await realpath(cached.entry.cwd).catch(() => null) === cached.entry.cwd) entries.push(cached.entry);
      continue;
    }
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
    if (!file) { unreadable = true; continue; }
    let entry: ProjectConversationEntry | null = null;
    try {
      const info = await file.stat();
      if (!info.isFile() || stampOf(info) !== stamp) { unreadable = true; continue; }
      // Codex has a metadata header. Claude can put cwd and branch in a turn header.
      // Inspect a small prefix only and discard message fields immediately.
      let sessionTitle: string | null = null;
      for await (const { line } of lines(file, 0, Math.min(16_384, info.size))) {
        const row = parse(line);
        if (provider === "claude" && row.type === "custom-title") sessionTitle = metadataTitle(row.customTitle);
        const header = provider === "codex" ? object(row.payload) : row;
        if (provider === "codex" && row.type !== "session_meta") break;
        if (typeof header.cwd !== "string") continue;
        const git = object(header.git);
        if (cwdMatches(header.cwd) && branchMatches(git.branch ?? header.gitBranch) &&
          await realpath(header.cwd).catch(() => null) === header.cwd) {
          entry = { provider, id: digest(`${provider === "claude" ? "claude_code" : provider}:${basename(path)}:${birth}`),
            nativeId, location: path, cwd: header.cwd, stamp, version: digest(stamp), title: metadataTitle(header.title) ?? sessionTitle, updated: new Date(updated).toISOString() };
          entries.push(entry);
        }
        break;
      }
    } catch {
      signal?.throwIfAborted();
      unreadable = true;
      continue;
    } finally { await file.close(); }
    if (projectHeaders.size >= 720) projectHeaders.delete(projectHeaders.keys().next().value!);
    projectHeaders.set(cacheKey, { stamp, entry });
  }
  await check();
  const titled = entries.map(entry => entry.provider === "codex" && codexTitles?.has(entry.nativeId)
    ? { ...entry, title: metadataTitle(codexTitles.get(entry.nativeId)) ?? entry.title } : entry);
  return { entries: titled, state: unreadable ? "unavailable" as const : limited ? "limited" as const : "ready" as const };
}

/** The project reader uses the indexed identities and reads complete, locally redacted user/answer exchanges. */
export async function* readProjectConversation(entry: ProjectConversationEntry, policy: ProjectSourcePolicy,
  check: () => Promise<void>, signal: AbortSignal, reportPending: () => void, from?: string | number): AsyncGenerator<Exchange<string | number>> {
  const branch = policy.ref.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/[^/]+\//, "");
  const permittedBranch = (value: unknown) => value === branch || value === policy.ref;
  const permittedCwd = (value: unknown): value is string => typeof value === "string" && normalize(value) === value
    && inside(value, policy.root) && !policy.exclude.some(path => inside(value, join(policy.root, path)));
  const blocked = () => new StudioJobError("knowledge_conversation_unavailable",
    "An approved conversation changed or could not be read completely. Its last complete position is saved.", false);
  const verify = async () => {
    await check();
    const info = await lstat(entry.location).catch(() => null);
    if (!info?.isFile() || await realpath(entry.location).catch(() => null) !== entry.location
      || !policy.conversationProviders.includes(entry.provider) || !policy.conversationRoots.some(root => inside(entry.location, root))
      || !permittedCwd(entry.cwd) || await realpath(entry.cwd).catch(() => null) !== entry.cwd
      || (entry.provider === "t3" ? `${info.dev}:${info.ino}` :
        `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}:${info.birthtimeMs}`) !== entry.stamp) throw blocked();
    return info;
  };
  const clean = (turn: RawTurn): RawTurn => {
    let text = redactConversation(turn.text, true).text;
    for (const path of [...policy.conversationRoots, policy.root, ...policy.exclude]) {
      text = text.replaceAll(path, "*".repeat(Array.from(path).length));
    }
    return { ...turn, text };
  };
  const start = "0000-01-01T00:00:00.000Z";
  const builder = new ExchangeBuilder<string | number>(
    entry.provider === "t3" ? "t3_code" : entry.provider === "claude" ? "claude_code" : "codex",
    entry.id, start, undefined, clean);
  let scanned = 0;
  let truncated = false;
  const push = (turn: RawTurn | null, before: string | number, after: string | number) => {
    signal.throwIfAborted();
    scanned += turn ? Buffer.byteLength(turn.text) : 0;
    if (scanned > MAX_SCAN_BYTES) throw new StudioJobError("knowledge_conversation_scan_limit",
      "This conversation exceeds the local scan limit. Its position has not advanced.", false);
    return builder.push(turn, before, after);
  };
  if (entry.provider === "t3") {
    const verifyThread = async () => {
      await verify();
      if (entry.version !== await t3FileVersion(entry.location)) throw blocked();
      for (const suffix of ["-wal", "-shm"]) {
        const ancillary = await lstat(entry.location + suffix).catch(error => {
          if (error.code !== "ENOENT") throw blocked();
          return null;
        });
        if (ancillary && !ancillary.isFile()) throw blocked();
      }
      const [row] = await t3Query(entry.location, `SELECT p.workspace_root AS root,
        coalesce(json_extract(t.payload_json,'$.worktreePath'),p.workspace_root) AS cwd,
        json_extract(t.payload_json,'$.branch') AS branch,
        coalesce(json_extract(t.payload_json,'$.lineage.parentThreadId'),json_extract(t.payload_json,'$.parentThreadId')) AS parent
        FROM orchestration_v2_projection_threads t JOIN projection_projects p USING(project_id)
        WHERE t.thread_id=${sqlString(entry.nativeId)} AND t.deleted_at IS NULL AND p.deleted_at IS NULL`, signal, true);
      if (!row || row.cwd !== entry.cwd || !permittedBranch(row.branch)) throw blocked();
      await verify();
      return { id: entry.nativeId, root: text(row.root), worktree: entry.cwd, branch, parent: text(row.parent), title: null, started: 0 };
    };
    let cursor = typeof from === "string" ? from : `${start}|`;
    for (;;) {
      const thread = await verifyThread();
      const rows = await t3Rows(entry.location, thread, start, cursor, 60, signal, true);
      await verify();
      if (!rows || entry.version !== await t3FileVersion(entry.location)) throw blocked();
      for (const { turn, position } of rows) {
        const closed = push(turn, cursor, position);
        cursor = position;
        if (closed) yield closed;
      }
      if (rows.length < 60) break;
    }
  } else {
    const agent = entry.provider === "claude" ? "claude_code" : "codex";
    const info = await verify();
    if (info.size > MAX_SCAN_BYTES) throw new StudioJobError("knowledge_conversation_scan_limit",
      "This conversation exceeds the local scan limit. Its position has not advanced.", false);
    const file = await open(entry.location, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = await file.stat();
      if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size) throw blocked();
      let before = typeof from === "number" ? from : 0;
      for await (const { line, next } of lines(file, before, info.size)) {
        if (line === null) throw new StudioJobError("knowledge_exchange_too_large", "A conversation line exceeds the local reader limit. Its position has not advanced.", false);
        const row = parse(line);
        if (!Object.keys(row).length && line.trim() !== "") throw blocked();
        if (agent === "codex" && row.type === "session_meta") {
          const header = object(row.payload);
          if (header.cwd !== entry.cwd || !permittedBranch(object(header.git).branch)) throw blocked();
        }
        if (agent === "claude_code" && row.cwd && (row.cwd !== entry.cwd || row.gitBranch && !permittedBranch(row.gitBranch))) throw blocked();
        if (agent === "codex" && row.type === "turn_context") {
          const context = object(row.payload);
          if (context.cwd && context.cwd !== entry.cwd || object(context.git).branch && !permittedBranch(object(context.git).branch)) throw blocked();
        }
        const turn = readTurn(agent, row, cwd => cwd === entry.cwd);
        const closed = push(turn?.role === "tool" ? null : turn, before, next);
        before = next;
        if (closed) yield closed;
      }
      truncated = before < info.size;
    } finally {
      await file.close();
      await verify();
    }
  }
  // An incomplete JSONL tail can contain the final turn. Leave the last exchange open.
  if (!truncated) {
    const rest = builder.flush();
    if (rest) yield rest;
    else if (builder.pending()) reportPending();
  } else reportPending();
}

async function resolveThread(ref: string, threads: T3Thread[], files: SessionFile[], home: string, matches: (cwd: unknown) => boolean, signal?: AbortSignal) {
  const key = referenceId(normalizeConversationReference(ref)).toLowerCase();
  const exact = threads.find(thread => referenceId(thread.id).toLowerCase() === key);
  const titles = exact ? [] : threads.filter(thread => thread.title && normalizeConversationReference(thread.title).toLowerCase() === key);
  const choices: Array<{ thread: T3Thread | null; file: SessionFile | null; ref: string; title: string }> =
    (exact ? [exact] : titles).map(thread => ({ thread, file: null, ref: thread.id, title: thread.title ?? "T3 Code thread" }));
  if (!exact) {
    const direct = files.filter(file => sessionId(file.path) === key);
    const codexTitles = direct.length ? new Map<string, string>() : await codexSessionTitles(home);
    if (direct.length) choices.length = 0;
    for (const file of direct.length ? direct : files) {
      if (choices.length >= 3) break;
      if (!direct.length && file.agent === "codex" && normalizeConversationReference(codexTitles.get(sessionId(file.path) ?? "") ?? "").toLowerCase() !== key) continue;
      const identity = await sessionIdentity(file, matches, signal, !direct.length);
      const title = identity?.title ?? codexTitles.get(identity?.id ?? "") ?? null;
      if (identity?.id && (direct.length || title && normalizeConversationReference(title).toLowerCase() === key)) {
        choices.push({ thread: null, file, ref: identity.id, title: title ?? file.agent });
      }
    }
  }
  const selected = choices.length === 1 ? choices[0] : null;
  const byId = new Map(threads.map(thread => [thread.id, thread]));
  let root = selected?.thread;
  const ancestors = new Set<string>();
  while (root?.parent && !ancestors.has(root.parent) && byId.has(root.parent)) {
    ancestors.add(root.id);
    root = byId.get(root.parent)!;
  }
  const ids = new Set(root ? [root.id] : []);
  for (let size = -1; size !== ids.size;) {
    size = ids.size;
    for (const thread of threads) if (thread.parent && ids.has(thread.parent)) ids.add(thread.id);
  }
  return {
    threads: threads.filter(thread => ids.has(thread.id)),
    files: selected?.file ? [selected.file] : [],
    resolution: {
      status: selected ? "matched" as const : choices.length ? "ambiguous" as const : "missing" as const,
      choices: choices.slice(0, 3).map(choice => ({ ref: choice.ref, title: redactConversation(choice.title).text.trim().slice(0, 150) || "Coding conversation" })),
    },
  };
}

/** Capture offsets without exporting transcript contents. The timestamp also fences newly discovered sessions. */
export async function knowledgeConversationEnds(repoPath: string, agents: ConversationAgent[], options: { home?: string; signal?: AbortSignal } = {}) {
  const cutoff = new Date().toISOString();
  const home = await realpath(options.home ?? homedir());
  const roots = await checkoutPaths(repoPath, options.signal);
  const matches = (cwd: unknown) => typeof cwd === "string" && isAbsolute(cwd) &&
    roots.some(root => normalize(cwd) === root || normalize(cwd).startsWith(root + "/"));
  const since = "1970-01-01T00:00:00.000Z";
  const positions: ConversationBatch["positions"] = {};
  const files = await projectSessionFiles({ repoPath, agents, since }, home, roots, matches, options.signal);
  for (const file of files.values()) {
    const identity = await sessionIdentity(file, matches, options.signal);
    if (identity) positions[identity.cursorId] = identity.size;
  }
  if (agents.includes("t3_code")) {
    const path = join(home, T3_DB);
    if (await realpath(path) !== path) throw new Error("Unrecognized T3 database path");
    const allowed = new Set((await t3Threads(path, since, options.signal))
      .filter(thread => t3Belongs(thread, matches, repoPath, home)).map(thread => thread.id));
    const ends = await t3Query(path, `SELECT m.thread_id AS id,
      max(max(m.updated_at,coalesce(r.completed_at,m.updated_at))||'|'||printf('%012d',m.rowid)) AS position
      FROM orchestration_v2_projection_messages m LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id
      WHERE m.streaming=0 AND max(m.updated_at,coalesce(r.completed_at,m.updated_at))<=${sqlString(cutoff)}
      GROUP BY m.thread_id`, options.signal);
    for (const end of ends) if (allowed.has(String(end.id)) && typeof end.position === "string") {
      positions[digest(`t3:${end.id}`)] = end.position;
    }
  }
  return { cutoff, positions: conversationPositions.parse(positions) };
}

// Keep comparison and receipt space in the native agent's metered context. Allow an
// exchange above the batch target to run alone when it still leaves comparison space.
const AGENT_BATCH_BYTES = 40_000;
const AGENT_EXCHANGE_BYTES = 56_000;

function agentExchangeBytes(turns: ConversationTurn[]) {
  // The broker meters serialized tool results. The header, part IDs, pagination,
  // and read head are in addition to the escaped turn text.
  return turns.reduce((bytes, { text }) => bytes + Buffer.byteLength(JSON.stringify(text))
    + TURN_OVERHEAD_BYTES + 100 * Math.floor(text.length / 1200), 0);
}

function exchangeLimit(bytes: number, turns: number) {
  return new StudioJobError("knowledge_exchange_too_large",
    `The complete exchange needs about ${bytes.toLocaleString("en-US")} serialized evidence bytes and has ${turns} turns. This reader allows ${AGENT_EXCHANGE_BYTES.toLocaleString("en-US")} bytes and ${MAX_RECORD_TURNS} turns per exchange. The source position has not advanced.`, false);
}

export async function collectKnowledgeConversations(input: {
  repoPath: string; agents: ConversationAgent[]; since: string; positions?: ConversationBatch["positions"];
  /** Read one recent owner-heavy conversation without moving the backfill. */
  quickTest?: boolean;
  projectLoop?: boolean;
  learning?: ConversationLearningScope;
  conversationAgent?: boolean;
  topicThreads?: string[];
  indexHeads?: boolean;
  /** Cumulative backfill progress from earlier runs. Absent when the backfill starts. */
  progress?: ConversationProgress | null;
}, options: {
  home?: string; signal?: AbortSignal;
  scheduled?: { limit?: number; record: (batch: ConversationBatch, exchanges: number) => Promise<void> };
} = {}): Promise<ConversationBatch> {
  const home = await realpath(options.home ?? homedir());
  const { signal } = options;
  const since = new Date(input.since).toISOString();
  const positions = conversationPositions.parse(input.positions ?? {});
  const roots = await checkoutPaths(input.repoPath, signal);
  const matches = (cwd: unknown) => typeof cwd === "string" && isAbsolute(cwd) && (() => {
    const path = normalize(cwd);
    return roots.some(root => path === root || path.startsWith(root + "/"));
  })();
  const heads: NonNullable<ConversationBatch["heads"]> = [];
  const batch: ConversationBatch = { turns: [], positions: {}, more: false, redactions: 0 };
  let bytes = 0;
  let scanned = 0;
  let consumed = 0;
  let oversized = 0;
  let exchangesRead = 0;
  const recordBytes = input.conversationAgent ? AGENT_BATCH_BYTES : RECORD_BUDGET_BYTES;
  const exchangeBytes = input.conversationAgent ? AGENT_EXCHANGE_BYTES : RECORD_BUDGET_BYTES;
  const costOf = (exchange: Exchange<string | number>) => input.conversationAgent ? agentExchangeBytes(exchange.turns) : exchange.cost;
  const explicitThread = input.learning?.kind === "thread";
  const groups = new Map<string, { cost: number; turns: number }>();
  const matchedThreads = new Set(input.topicThreads);
  /** Adds one whole exchange. False when the batch is full, which leaves the cursor before this exchange. */
  const place = (agent: ConversationAgent, id: string, exchange: Exchange<string | number>) => {
    if (input.projectLoop) {
      exchange = { ...exchange, turns: exchange.turns.filter(turn => !isTaskOrder(turn.text)) };
    }
    const head = input.indexHeads || input.learning?.kind === "topic" ? exchangeHead(exchange.turns.map(turn => turn.text)) : "";
    if (head && input.indexHeads && heads.length >= 100) { batch.more = true; return false; }
    if (input.learning?.kind === "topic") {
      const match = relevantExchange(exchange.turns.map(turn => turn.text).join("\n"), input.learning.terms);
      if (!match && !(input.conversationAgent && matchedThreads.has(id))) {
        batch.positions[id] = exchange.position;
        return true;
      }
    }
    const group = groups.get(id) ?? { cost: 0, turns: 0 };
    // One record is one comparison. Legacy extraction counts oversized exchanges as skipped.
    const cost = costOf(exchange);
    const tooBig = cost > exchangeBytes || exchange.turns.length > MAX_RECORD_TURNS;
    if (explicitThread && !input.conversationAgent && exchangesRead + oversized >= THREAD_EXCHANGES_PER_BATCH && exchange.turns.length) {
      batch.more = true;
      return false;
    }
    if (tooBig && input.conversationAgent) {
      if (!batch.turns.length) throw exchangeLimit(cost, exchange.turns.length);
      batch.more = true;
      return false;
    }
    if (!tooBig) {
      if (exchange.turns.length && exchangesRead >= (options.scheduled?.limit ?? Infinity)) { batch.more = true; return false; }
      if ((input.projectLoop || options.scheduled) && exchange.turns.length && groups.size > 0 && !groups.has(id)) { batch.more = true; return false; }
      if (!(id in batch.positions) && Object.keys(batch.positions).length >= 100) { batch.more = true; return false; }
      if (batch.turns.length && (bytes + cost > MAX_BATCH_BYTES || batch.turns.length + exchange.turns.length > MAX_BATCH_TURNS
        || (cost > 0 && group.turns > 0 && group.cost + cost > recordBytes)
        || group.turns + exchange.turns.length > MAX_RECORD_TURNS)) { batch.more = true; return false; }
    } else oversized++;
    if (!tooBig && exchange.turns.length) {
      if (head && input.indexHeads) heads.push({
        id: digest(`${id}:${exchange.position}`), conversation: id, at: exchange.turns.at(-1)!.timestamp, text: head,
      });
      exchangesRead++;
      if (input.conversationAgent && input.learning?.kind === "topic") {
        matchedThreads.delete(id);
        matchedThreads.add(id);
      }
      batch.turns.push(...exchange.turns);
      bytes += cost;
      groups.set(id, { cost: group.cost + cost, turns: group.turns + exchange.turns.length });
    }
    batch.redactions += exchange.redactions;
    consumed += exchange.consumed;
    batch.positions[id] = exchange.position;
    return true;
  };

  const files = await projectSessionFiles({ repoPath: input.repoPath, agents: input.agents, since }, home, roots, matches, signal);

  if (input.quickTest) {
    type Choice = { id: string; agent: ConversationAgent; exchanges: Exchange<number | string>[] };
    let chosen: Choice | null = null;
    const preferred = (exchanges: Exchange<number | string>[]) => !chosen ||
      conversationOwnerCount(exchanges) > conversationOwnerCount(chosen.exchanges) ||
      (conversationOwnerCount(exchanges) === conversationOwnerCount(chosen.exchanges) &&
        (exchanges.at(-1)?.turns.at(-1)?.timestamp ?? "") > (chosen.exchanges.at(-1)?.turns.at(-1)?.timestamp ?? ""));
    for (const { path, agent } of [...files.values()].sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path)).slice(0, 60)) {
      signal?.throwIfAborted();
      const turns = await readFileTurns(path, agent, matches, since, signal);
      if (!turns) continue;
      const info = await stat(path);
      const id = digest(`${agent}:${basename(path)}:${info.birthtimeMs}`);
      const builder = new ExchangeBuilder<number>(agent, id, since);
      const exchanges: Exchange<number>[] = [];
      turns.forEach((turn, index) => { const closed = builder.push(input.projectLoop && turn.role === "tool" ? null : turn, index, index + 1); if (closed) exchanges.push(closed); });
      const rest = builder.flush(true);
      if (rest) exchanges.push(rest);
      if (!exchanges.some(exchange => exchange.turns.length)) continue;
      if (preferred(exchanges)) chosen = { id, agent, exchanges };
    }
    if (input.agents.includes("t3_code")) {
      const t3 = await ownerHeavyT3Conversations({ home, repoPath: input.repoPath, since, signal });
      batch.t3 = t3.status;
      const heavy = t3.conversations[0];
      if (heavy && preferred(heavy.list)) chosen = { id: heavy.id, agent: "t3_code", exchanges: heavy.list };
    }
    if (chosen) {
      // The whole conversation when it fits. Otherwise its last whole exchanges: newest first, so the budget drops the oldest.
      let cost = 0;
      const kept: Exchange<number | string>[] = [];
      for (const exchange of [...chosen.exchanges].reverse()) {
        if (!exchange.turns.length) continue;
        const size = costOf(exchange);
        if (size > exchangeBytes || exchange.turns.length > MAX_RECORD_TURNS) {
          if (input.conversationAgent) {
            if (!kept.length) throw exchangeLimit(size, exchange.turns.length);
            break;
          }
          if (size > exchangeBytes) { oversized++; continue; }
        }
        if ((kept.length > 0 && cost + size > recordBytes) ||
          kept.reduce((sum, item) => sum + item.turns.length, 0) + exchange.turns.length > MAX_RECORD_TURNS) break;
        kept.unshift(exchange);
        cost += size;
      }
      for (const exchange of kept) { batch.turns.push(...exchange.turns); batch.redactions += exchange.redactions; }
    }
    return conversationResult.parse({ ...batch, positions: {}, more: false, ...(oversized ? { oversized } : {}) });
  }
  const startProgress = !input.learning && !input.indexHeads && !input.progress?.complete && !Object.keys(positions).length && !input.progress;
  const countedTotal = startProgress ? await countTurns([...files.values()], matches, since, signal) : null;

  let localSessions = [...files.values()];
  const t3Path = join(home, T3_DB);
  let t3Sessions: T3Thread[] = [];
  if (input.projectLoop && input.agents.includes("t3_code")) {
    try {
      if (await realpath(t3Path) !== t3Path) throw new Error("Unrecognized T3 database path");
      t3Sessions = (await t3Threads(t3Path, since, signal, input.learning?.kind === "thread")).filter(thread => t3Belongs(thread, matches, input.repoPath, home));
      batch.t3 = "readable";
    } catch { signal?.throwIfAborted(); batch.t3 = "unavailable"; }
  }
  if (input.learning?.kind === "thread") {
    const resolved = await resolveThread(input.learning.ref, t3Sessions, localSessions, home, matches, signal);
    batch.resolution = resolved.resolution;
    localSessions = resolved.files;
    t3Sessions = resolved.threads;
  }

  if (explicitThread && input.conversationAgent && t3Sessions.length > 1) {
    // Merge the oldest unread exchanges across the family. Leave every omitted exchange at its
    // old position so the next bounded collection reads it, including branches discovered later.
    if (t3Sessions.length > 120) throw new Error("The T3 Code thread family exceeds the supported number of threads.");
    type Candidate = { id: string; exchange: Exchange<string>; at: number; bytes: number };
    const selected: Candidate[] = [];
    const compare = (a: Candidate, b: Candidate) => a.at - b.at || a.id.localeCompare(b.id) || a.exchange.position.localeCompare(b.exchange.position);
    let firstOversized: Candidate | undefined;
    let cost = 0;
    let count = 0;
    for (const thread of t3Sessions) {
      const id = digest(`t3:${thread.id}`);
      const saved = typeof positions[id] === "string" ? positions[id] : null;
      const outcome = await t3Exchanges(t3Path, thread, id, since, saved, signal, exchange => {
        exchange.turns = exchange.turns.filter(turn => !isTaskOrder(turn.text));
        const at = Date.parse(exchange.turns.at(-1)?.timestamp ?? exchange.position.split("|", 1)[0]);
        const bytes = costOf(exchange);
        const candidate = { id, exchange, at, bytes };
        if (bytes > exchangeBytes || exchange.turns.length > MAX_RECORD_TURNS) {
          if (!firstOversized || compare(candidate, firstOversized) < 0) firstOversized = candidate;
          return false;
        }
        selected.push(candidate);
        selected.sort(compare);
        cost += bytes;
        count += exchange.turns.length;
        while ((cost > recordBytes && selected.filter(item => item.bytes > 0).length > 1) || count > MAX_RECORD_TURNS) {
          const omitted = selected.pop()!;
          cost -= omitted.bytes;
          count -= omitted.exchange.turns.length;
          batch.more = true;
        }
        return selected.some(item => item.exchange === exchange);
      }, [], true);
      if (outcome === "unavailable") throw new Error("The T3 Code thread family could not be read completely.");
    }
    if (firstOversized) {
      while (selected.length && compare(selected.at(-1)!, firstOversized) >= 0) selected.pop();
      if (!selected.some(item => item.bytes > 0)) throw exchangeLimit(firstOversized.bytes, firstOversized.exchange.turns.length);
      batch.more = true;
    }
    for (const { id, exchange } of selected) {
      batch.positions[id] = exchange.position;
      batch.turns.push(...exchange.turns);
      batch.redactions += exchange.redactions;
    }
    batch.turns.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    batch.threadRead = { exchanges: selected.filter(item => item.exchange.turns.length > 0).length,
      subagents: t3Sessions.length - 1, skipped: 0 };
    return conversationResult.parse(batch);
  }

  if (explicitThread && t3Sessions.length > 1) {
    if (t3Sessions.length > 120) throw new Error("The T3 Code thread family exceeds the supported number of threads.");
    // Compare the family in one extraction. If it exceeds the record budget, keep the newest
    // whole exchanges so an earlier state can never be proposed in a separate, older batch.
    const newest: Exchange<string>[] = [];
    const endedAt = (exchange: Exchange<string>) => Date.parse(exchange.turns.at(-1)!.timestamp);
    let cutoff = -Infinity;
    let cost = 0;
    let count = 0;
    for (const thread of t3Sessions) {
      const id = digest(`t3:${thread.id}`);
      const saved = typeof positions[id] === "string" ? positions[id] : null;
      const outcome = await t3Exchanges(t3Path, thread, id, since, saved, signal, exchange => {
        batch.positions[id] = exchange.position;
        batch.redactions += exchange.redactions;
        exchange.turns = exchange.turns.filter(turn => !isTaskOrder(turn.text));
        if (!exchange.turns.length) return true;
        if (endedAt(exchange) < cutoff || exchange.cost > RECORD_BUDGET_BYTES || exchange.turns.length > MAX_RECORD_TURNS) {
          oversized++;
          return true;
        }
        newest.push(exchange);
        newest.sort((a, b) => endedAt(a) - endedAt(b));
        cost += exchange.cost;
        count += exchange.turns.length;
        while (cost > RECORD_BUDGET_BYTES || count > MAX_RECORD_TURNS || newest.length > THREAD_EXCHANGES_PER_BATCH) {
          const omitted = newest.shift()!;
          cutoff = endedAt(omitted);
          cost -= omitted.cost;
          count -= omitted.turns.length;
          oversized++;
        }
        return true;
      }, [], true);
      if (outcome === "unavailable") throw new Error("The T3 Code thread family could not be read completely.");
    }
    batch.turns = newest.flatMap(exchange => exchange.turns).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    batch.threadRead = { exchanges: newest.length, subagents: t3Sessions.length - 1, skipped: oversized };
    return conversationResult.parse(batch);
  }

  async function collectFile({ path, agent }: typeof localSessions[number]) {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
    if (!file) return;
    try {
      const info = await file.stat();
      const id = digest(`${agent}:${basename(path)}:${info.birthtimeMs}`);
      let branch: string | undefined;
      if (agent === "codex") {
        const first = await lines(file, 0, Math.min(info.size, MAX_LINE)).next();
        const header = parse(first.value?.line ?? null);
        if (header.type !== "session_meta" || !matches(object(header.payload).cwd)) return;
        branch = codeRef.safeParse(object(object(header.payload).git).branch).data;
      }
      const saved = batch.positions[id] ?? positions[id];
      const offset = typeof saved === "number" && saved <= info.size ? saved : 0;
      const builder = new ExchangeBuilder<number>(agent, id, since);
      let before = offset;
      let full = false;
      for await (const { line, next } of lines(file, offset, info.size)) {
        signal?.throwIfAborted();
        if (line === null && input.conversationAgent) {
          if (!batch.turns.length) throw new StudioJobError("knowledge_exchange_too_large",
            "A conversation line exceeds the local reader limit. Its position has not advanced.", false);
          batch.more = true;
          full = true;
          break;
        }
        const turn = readTurn(agent, parse(line), matches);
        const usable = turn && (!input.projectLoop || turn.role !== "tool");
        const closed = builder.push(usable ? (branch ? { ...turn, branch } : turn) : null, before, next);
        scanned += next - before;
        before = next;
        if (closed) {
          if (!place(agent, id, closed)) { full = true; break; }
          // The scan budget is only checked between exchanges, so an exchange is never split.
          if (scanned >= MAX_SCAN_BYTES) { batch.more = true; full = true; break; }
        }
      }
      if (!full) {
        const rest = builder.flush();
        if (rest) { if (!place(agent, id, rest)) full = true; }
        // Trailing lines that are not turns need not be read again.
        else if (!builder.pending() && offset < info.size) batch.positions[id] = info.size;
      }
    } finally { await file.close(); }
  }

  const sources = [...localSessions.map(file => ({ started: input.projectLoop ? file.started : file.updated, file })),
    ...t3Sessions.map(thread => ({ started: thread.started, thread }))]
    .sort((a, b) => a.started - b.started);
  for (const source of sources) {
    signal?.throwIfAborted();
    if (Object.keys(batch.positions).length >= 100 || scanned >= MAX_SCAN_BYTES) { batch.more = true; break; }
    if ("file" in source) await collectFile(source.file);
    else {
      const id = digest(`t3:${source.thread.id}`);
      const saved = typeof positions[id] === "string" ? positions[id] : null;
      const outcome = await t3Exchanges(t3Path, source.thread, id, since, saved, signal, exchange => place("t3_code", id, exchange), [], true);
      if (outcome === "unavailable") batch.t3 = "unavailable";
    }
    if (batch.more) break;
  }
  if (!input.projectLoop && input.agents.includes("t3_code") && !batch.more) await collectT3(home, input.repoPath, since, matches, positions, batch, place, signal, roots);
  else if (!input.projectLoop && input.agents.includes("t3_code")) batch.t3 = await knowledgeT3ConversationCapability(home);
  // Progress counts turns read, oldest first. The total is counted once when the backfill starts and refined if reading passes it.
  if (!input.progress?.complete && (input.progress || countedTotal)) {
    const previous = input.progress ?? { read: 0, total: countedTotal!.total, estimated: countedTotal!.estimated };
    const read = previous.read + consumed;
    batch.progress = conversationProgress.parse({ read, total: Math.max(previous.total, read), ...(previous.estimated || input.agents.includes("t3_code") ? { estimated: true } : {}),
      ...(batch.more ? {} : { complete: true }) });
  }
  if (explicitThread && batch.resolution?.status === "matched") {
    batch.threadRead = { exchanges: exchangesRead, subagents: Math.max(0, t3Sessions.length - 1), skipped: oversized };
  }
  if (input.conversationAgent && input.learning?.kind === "topic") batch.matchedThreads = [...matchedThreads].slice(-2000);
  await options.scheduled?.record(batch, exchangesRead);
  return conversationResult.parse({ ...batch, ...(heads.length ? { heads } : {}), ...(oversized ? { oversized } : {}) });
}

/** Counts only. Used by the stats script; it reports sizes and never returns message text. */
export interface ConversationStageStats { turns: number; bytes: number }
export interface ConversationAgentStats {
  /** Every readable turn as written. */ source: ConversationStageStats;
  /** The previous pipeline: redacted and cut at 2,000 characters, one turn per record line, 40-turn and 13 KB batches. */ before: ConversationStageStats;
  /** Sessions Claude Code or Codex wrote for a T3 Code thread, skipped because T3 is read instead. */ duplicates: ConversationStageStats;
  /** After skipping duplicates, before dropping empty messages (no cut). */ afterDuplicates: ConversationStageStats;
  /** Bare acknowledgements, repeated and wrapper messages removed. */ lowValueDropped: ConversationStageStats;
  /** Final: whole exchanges, edit lines collapsed, nothing cut. */ after: ConversationStageStats & { exchanges: number; conversations: number; oversizedExchanges: number };
}
export interface ConversationStats {
  agents: Record<string, ConversationAgentStats>;
  before: { conversations: number; modelCalls: number; payloadTokens: number };
  after: { conversations: number; exchanges: number; records: number; modelCalls: number; payloadTokens: number; largestRecordTokens: number; oversizedExchanges: number };
  promptTokensPerCall: number;
}

/** Plan the units of one saved record the way the database does: 48 units or 18,000 bytes per call. */
function oldCalls(costs: number[]) {
  let calls = 0, count = 0, bytes = 0;
  for (const cost of costs) {
    if (count === 48 || bytes + cost > 18_000) { calls++; count = 0; bytes = 0; }
    count++; bytes += cost;
  }
  return calls + (count ? 1 : 0);
}

export async function measureKnowledgeConversations(input: { repoPath: string; agents: ConversationAgent[]; since: string; promptBytes?: number },
  options: { home?: string; signal?: AbortSignal } = {}): Promise<ConversationStats> {
  const home = await realpath(options.home ?? homedir());
  const { signal } = options;
  const since = new Date(input.since).toISOString();
  const roots = await checkoutPaths(input.repoPath, signal);
  const matches = (cwd: unknown) => typeof cwd === "string" && isAbsolute(cwd) && (() => {
    const path = normalize(cwd);
    return roots.some(root => path === root || path.startsWith(root + "/"));
  })();
  const zero = (): ConversationStageStats => ({ turns: 0, bytes: 0 });
  const agents: Record<string, ConversationAgentStats> = {};
  const stats = (agent: string) => agents[agent] ??= { source: zero(), before: zero(), duplicates: zero(), afterDuplicates: zero(), lowValueDropped: zero(),
    after: { ...zero(), exchanges: 0, conversations: 0, oversizedExchanges: 0 } };
  const add = (stage: ConversationStageStats, text: string) => { stage.turns++; stage.bytes += Buffer.byteLength(text); };
  const oldSeq: Array<{ id: string; cost: number }> = [];
  const newRecords: number[] = [];
  const conversationsBefore = new Set<string>();
  let exchanges = 0, oversized = 0;
  const conversationsAfter = new Set<string>();
  const perAgent = new Map<string, Set<string>>();

  const measureConversation = (agent: ConversationAgent, id: string, turns: RawTurn[], duplicate: boolean) => {
    const s = stats(agent);
    const shaper = new ExchangeShaper();
    const builder = new ExchangeBuilder<number>(agent, id, since, shaper);
    const untouched = new ExchangeShaper();
    const done: Exchange<number>[] = [];
    turns.forEach((turn, index) => {
      if (!turn.text || turn.timestamp < since) return;
      add(s.source, turn.text);
      const clean = redactConversation(turn.text);
      const cut = [...clean.text].slice(0, 2000).join("").slice(0, 4000);
      if (!cut || !cut.replaceAll("[redacted]", "").trim()) return;
      add(s.before, cut);
      oldSeq.push({ id, cost: Buffer.byteLength(JSON.stringify({ ...turn, text: cut, agent, conversation: id })) });
      conversationsBefore.add(id);
      if (duplicate) { add(s.duplicates, clean.text); return; }
      add(s.afterDuplicates, clean.text);
      if ("drop" in untouched.shape(id, turn.role, clean.text)) add(s.lowValueDropped, clean.text);
      const closed = builder.push(turn, index, index + 1);
      if (closed) done.push(closed);
    });
    if (duplicate) return;
    const rest = builder.flush(true);
    if (rest) done.push(rest);
    // Pack exchanges into records with the same rules as the live collection.
    let cost = 0, count = 0;
    const flush = () => { if (cost) { newRecords.push(cost); cost = 0; count = 0; } };
    for (const exchange of done) {
      if (!exchange.turns.length) continue;
      exchanges++;
      if (exchange.cost > RECORD_BUDGET_BYTES) { oversized++; s.after.oversizedExchanges++; continue; }
      if (cost && (cost + exchange.cost > RECORD_BUDGET_BYTES || count + exchange.turns.length > MAX_RECORD_TURNS)) flush();
      cost += exchange.cost; count += exchange.turns.length;
      s.after.exchanges++;
      s.after.turns += exchange.turns.length;
      s.after.bytes += exchange.turns.reduce((sum, turn) => sum + Buffer.byteLength(turn.text), 0);
      conversationsAfter.add(id);
      perAgent.set(agent, (perAgent.get(agent) ?? new Set()).add(id));
    }
    flush();
  };

  const files = await projectSessionFiles({ repoPath: input.repoPath, agents: input.agents, since }, home, roots, matches, signal, true);
  for (const { path, agent, duplicate } of [...files.values()].sort((a, b) => a.updated - b.updated || a.path.localeCompare(b.path))) {
    signal?.throwIfAborted();
    const turns = await readFileTurns(path, agent, matches, since, signal);
    if (turns) measureConversation(agent, digest(`${agent}:${basename(path)}`), turns, duplicate);
  }
  if (input.agents.includes("t3_code")) {
    const db = join(home, T3_DB);
    if (await realpath(db).catch(() => null) === db) {
      for (const thread of (await t3Threads(db, since, signal)).filter(item => t3Belongs(item, matches, input.repoPath, home))) {
        const turns: RawTurn[] = [];
        let cursor = `${since}|`;
        for (;;) {
          const rows = await t3Rows(db, thread, since, cursor, 60, signal);
          if (!rows?.length) break;
          turns.push(...rows.map(row => row.turn));
          cursor = rows.at(-1)!.position;
          if (rows.length < 60) break;
        }
        measureConversation("t3_code", digest(`t3:${thread.id}`), turns, false);
      }
    }
  }
  for (const [agent, s] of Object.entries(agents)) s.after.conversations = perAgent.get(agent)?.size ?? 0;

  // The previous batching: 40 turns or 13 KB per batch, one call group per conversation in the batch.
  const before = { calls: 0, payload: 0 };
  let batch: Array<{ id: string; cost: number }> = [];
  let batchBytes = 0;
  const closeBatch = () => {
    const groups = new Map<string, number[]>();
    for (const entry of batch) groups.set(entry.id, [...(groups.get(entry.id) ?? []), entry.cost + TURN_OVERHEAD_BYTES - 120]);
    for (const costs of groups.values()) { before.calls += oldCalls(costs); before.payload += costs.reduce((sum, cost) => sum + cost, 0); }
    batch = []; batchBytes = 0;
  };
  for (const entry of oldSeq) {
    if (batch.length >= 40 || batchBytes + entry.cost > 13_000) closeBatch();
    batch.push(entry); batchBytes += entry.cost;
  }
  closeBatch();
  const prompt = input.promptBytes ?? 6000;
  const promptTokens = Math.ceil(prompt / 4);
  const afterPayload = newRecords.reduce((sum, cost) => sum + cost, 0);
  return {
    agents,
    before: { conversations: conversationsBefore.size, modelCalls: before.calls, payloadTokens: Math.ceil(before.payload / 4) + before.calls * promptTokens },
    after: { conversations: conversationsAfter.size, exchanges, records: newRecords.length, modelCalls: newRecords.length,
      payloadTokens: Math.ceil(afterPayload / 4) + newRecords.length * promptTokens, largestRecordTokens: Math.ceil(Math.max(0, ...newRecords) / 4), oversizedExchanges: oversized },
    promptTokensPerCall: promptTokens,
  };
}

export function createKnowledgeConversationsHandler(deps: { enabled: () => boolean; repositories?: () => string[]; home?: string; recovery?: ConversationRecovery }): StudioJobHandler {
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
    const scheduled = job.payload.conversationAgent === true ? await deps.recovery?.collection(job) : undefined;
    return collectKnowledgeConversations({ ...target, repoPath: root, since, positions: conversationPositions.parse(job.payload.positions ?? {}),
      learning: job.payload.conversationLearning ? conversationLearningScope.parse(job.payload.conversationLearning) : undefined,
      conversationAgent: job.payload.conversationAgent === true, topicThreads: conversationThreadMatches.parse(job.payload.topicThreads ?? []), indexHeads: job.payload.conversationIndex === true, quickTest: job.payload.quickTest === true, projectLoop: job.payload.localProjectCollection === true, progress: progress.success ? progress.data : null }, { signal, home: deps.home, scheduled });
  };
}
