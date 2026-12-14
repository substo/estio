import { execFile, spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { promisify } from "node:util";
import {
  codePositions, codeProgress, codeResult, QUICK_TEST_COMMITS, readCodeTarget, type CodeBatch, type CodeChange, type CodeCommit, type CodeFeature, type CodeTarget,
} from "../knowledge-code-policy";
import { configuredKnowledgeRepositories } from "../knowledge-watches-repository";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { buildCodeMap, isCodeSourcePath, renderDigest, type CodeMap, type SourceFile } from "./knowledge-code-map";
import { redactConversation, redactEvidenceSecrets } from "./knowledge-conversation-redaction";

const run = promisify(execFile);
const MAX_BATCH_FEATURES = 12;
const MAX_BATCH_BYTES = 74_000;
const MAX_CHANGE_BYTES = 15_000;
export const MAX_FILE_BYTES = 400_000;
const MAX_TOTAL_BYTES = 96 * 1024 * 1024;
const GIT_ENV: NodeJS.ProcessEnv = { NODE_ENV: "production", PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
const SHA = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;

export interface CodeGit {
  /** Runs a read-only Git command in the checkout and returns stdout. */
  (args: string[], options?: { maxBuffer?: number }): Promise<string>;
}

export function createCodeGit(root: string, signal?: AbortSignal): CodeGit {
  const base = ["--no-pager", "--no-replace-objects", "--literal-pathspecs", "-c", "core.hooksPath=/dev/null", "-c", "core.quotepath=off"];
  return async (args, options = {}) => (await run("/usr/bin/git", [...base, ...args], {
    cwd: root, signal, maxBuffer: options.maxBuffer ?? 16_000_000, timeout: 60_000, encoding: "utf8", env: GIT_ENV,
  })).stdout;
}

/** Streams blobs through one `git cat-file --batch` process. Object IDs come from `ls-tree` and are verified before use. */
export async function readBlobs(root: string, oids: string[], signal?: AbortSignal): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!oids.length) return out;
  const child = spawn("/usr/bin/git", ["--no-pager", "--no-replace-objects", "cat-file", "--batch"], {
    cwd: root, stdio: ["pipe", "pipe", "ignore"], signal,
    env: GIT_ENV,
  });
  const chunks: Buffer[] = [];
  let size = 0;
  const done = new Promise<void>((resolve, reject) => {
    child.stdout.on("data", (chunk: Buffer) => { size += chunk.length; if (size > MAX_TOTAL_BYTES) { child.kill(); reject(new Error("Repository too large")); } else chunks.push(chunk); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error("Git could not read committed blobs.")));
  });
  child.stdin.on("error", () => undefined);
  child.stdin.end(oids.join("\n") + "\n");
  await done;
  const buffer = Buffer.concat(chunks);
  let offset = 0;
  for (const oid of oids) {
    const newline = buffer.indexOf(10, offset);
    if (newline < 0) throw new Error("Incomplete committed Git blobs.");
    const header = buffer.subarray(offset, newline).toString("utf8").split(" ");
    if (header[0] !== oid || header[1] !== "blob") throw new Error("Committed Git blob missing.");
    const length = Number(header[2]);
    out.set(oid, buffer.subarray(newline + 1, newline + 1 + length).toString("utf8"));
    offset = newline + 1 + length + 1;
  }
  return out;
}

export interface CodeSnapshot { commit: string; committedAt: string; files: SourceFile[]; fileCount: number }

export async function resolveCodeCommit(ref: string, git: CodeGit, pinned?: string | null, immutable = false) {
  const unavailable = (message: string) => new StudioJobError("knowledge_code_unavailable", message, false);
  if (immutable && (!pinned || !SHA.test(pinned))) throw unavailable("The pinned Git revision is invalid.");
  let commit = immutable ? pinned! : "";
  const candidates = /^refs\/(?:heads|remotes)\//.test(ref) ? [ref] : [`refs/heads/${ref}`, `refs/remotes/origin/${ref}`];
  for (const candidate of immutable ? [] : candidates) {
    commit = (await git(["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], { maxBuffer: 512 }).catch(() => "")).trim();
    if (SHA.test(commit)) break;
    commit = "";
  }
  if (!commit) throw unavailable(`The branch ${ref} was not found in this checkout.`);
  if (!immutable && pinned && SHA.test(pinned) && await git(["merge-base", "--is-ancestor", pinned, commit], { maxBuffer: 512 }).then(() => true, () => false)) commit = pinned;
  return commit;
}

export async function readCodeTree(ref: string, git: CodeGit, pinned?: string | null, immutable = false, includePath = isCodeSourcePath, checkSizes = true, pathspec?: string) {
  const commit = await resolveCodeCommit(ref, git, pinned, immutable);
  const committedAt = (await git(["show", "-s", "--format=%cI", commit], { maxBuffer: 512 })).trim();
  const listing = (await git(["ls-tree", checkSizes ? "-rlz" : "-rz", commit, "--", ...(pathspec ? [pathspec] : [])], { maxBuffer: 64_000_000 })).split("\0");
  const entries: Array<{ path: string; blob: string }> = [];
  for (const row of listing) {
    const match = row.match(/^100(?:644|755) blob ([a-f0-9]{40,64})(?: +(\d+))?\t(.+)$/);
    if (match && (!checkSizes || Number(match[2]) <= MAX_FILE_BYTES) && includePath(match[3])) entries.push({ path: match[3], blob: match[1] });
  }
  entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { commit, committedAt, files: entries, fileCount: listing.length };
}

export async function readCodeSnapshot(root: string, ref: string, git: CodeGit, signal?: AbortSignal, pinned?: string | null, immutable = false, includePath = isCodeSourcePath): Promise<CodeSnapshot> {
  const tree = await readCodeTree(ref, git, pinned, immutable, includePath);
  const entries = tree.files;
  const blobs = await readBlobs(root, [...new Set(entries.map(entry => entry.blob))], signal);
  const files = entries.flatMap(entry => {
    const text = blobs.get(entry.blob);
    return text === undefined || text.includes("\u0000") ? [] : [{ path: entry.path, blob: entry.blob, text }];
  });
  return { ...tree, files };
}

interface RawCommit { sha: string; at: string; subject: string; files: Array<{ path: string; added: number; removed: number }> }

/** Commits on the tracked ref: since a cursor when it is an ancestor, otherwise the newest N (or all). */
export async function readCodeCommits(git: CodeGit, tip: string, input: { cursor?: string | null; backfill: CodeTarget["backfill"]; quickTest?: boolean }): Promise<{ commits: RawCommit[]; fromCursor: boolean }> {
  let range = [tip];
  let fromCursor = false;
  if (!input.quickTest && input.cursor && SHA.test(input.cursor)) {
    const ancestor = await git(["merge-base", "--is-ancestor", input.cursor, tip], { maxBuffer: 512 }).then(() => true, () => false);
    if (ancestor) { range = [`${input.cursor}..${tip}`]; fromCursor = true; }
  }
  const limit = fromCursor ? [] : input.quickTest ? ["-n", String(QUICK_TEST_COMMITS)] : input.backfill === "all" ? [] : ["-n", String(input.backfill)];
  const text = await git(["log", "--diff-merges=first-parent", "--no-renames", "--numstat", "--format=%x1e%H%x1f%aI%x1f%s", ...limit, ...range, "--"], { maxBuffer: 128_000_000 });
  const commits: RawCommit[] = [];
  for (const block of text.split("\x1e").slice(1)) {
    const [head, ...rest] = block.split("\n");
    const [sha, at, subject] = head.split("\x1f");
    if (!SHA.test(sha ?? "")) continue;
    const files = rest.flatMap(line => {
      const match = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      return match ? [{ path: match[3], added: match[1] === "-" ? 0 : Number(match[1]), removed: match[2] === "-" ? 0 : Number(match[2]) }] : [];
    });
    commits.push({ sha, at: new Date(at).toISOString(), subject: subject ?? "", files });
  }
  return { commits, fromCursor };
}

/** Hunk summaries for one commit: changed line ranges mapped to the functions they touch, with a few redacted lines. */
async function readHunks(git: CodeGit, sha: string, paths: string[], map: CodeMap, snapshot: CodeSnapshot) {
  const symbols = new Map<string, Set<string>>();
  const snippets = new Map<string, string[]>();
  const atMapCommit = sha === snapshot.commit;
  const selected = paths.slice(0, 40);
  const sources = new Map(atMapCommit ? snapshot.files.filter(file => selected.includes(file.path))
    .map(file => [file.path, file.text.split(/\r?\n/)]) : []);
  if (!paths.length) return { symbols, snippets };
  const diff = await git(["show", "--format=", "--diff-merges=first-parent", "--unified=0", "--no-renames", "--no-ext-diff", "--no-textconv", sha, "--", ...selected], { maxBuffer: 3_000_000 }).catch(() => "");
  let path = "";
  let lines = 0;
  let position = 0;
  for (const line of redactEvidenceSecrets(diff, "lines").split("\n")) {
    const file = line.match(/^\+\+\+ b\/(.+)$/);
    if (file) { path = file[1]; lines = 0; continue; }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@(?: (.*))?/);
    if (hunk && path) {
      const from = Number(hunk[1]), to = from + Math.max(0, Number(hunk[2] ?? 1) - 1);
      position = from;
      for (const fn of map.files.get(path)?.exports ?? []) {
        const heading = hunk[3]?.match(/\b([A-Za-z_$][\w$]*)\s*\(/)?.[1];
        if (atMapCommit ? fn.from <= to && fn.to >= from : fn.name === heading) {
          const names = symbols.get(path) ?? new Set<string>();
          names.add(fn.name);
          symbols.set(path, names);
        }
      }
      lines = 0;
    } else if (path && line.startsWith("+") && !line.startsWith("+++")) {
      const excerpt = sources.get(path)?.[position++ - 1];
      if (!excerpt || lines >= 2) continue;
      const text = redactConversation(excerpt.trim()).text.replace(/(["'`])(?:\\.|(?!\1).)*?\1/g, "[literal]");
      if (text.length > 2 && !/process\.env|(?:secret|token|password|credential|api.?key)\s*[:=]/i.test(text)) {
        (snippets.get(path) ?? snippets.set(path, []).get(path)!).push(`+${text.slice(0, 90)}`);
        lines++;
      }
    }
  }
  return { symbols, snippets };
}

export interface CodeCollectInput {
  target: CodeTarget; positions: Record<string, string>; cursor: string | null; quickTest: boolean;
  processed?: string[];
  changeOffset?: number;
  snapshotCommit?: string | null;
  progress?: { read: number; total: number; startedAt?: string } | null;
}

/** Everything the Mac can say about the tracked ref, within one bounded batch. Deterministic: no model, no network, read-only Git. */
export async function collectKnowledgeCode(input: CodeCollectInput, deps: { git: CodeGit; root: string; signal?: AbortSignal }): Promise<CodeBatch> {
  const { git, root, signal } = deps;
  const snapshot = await readCodeSnapshot(root, input.target.ref, git, signal, input.quickTest ? null : input.snapshotCommit);
  snapshot.files = snapshot.files.filter(file => redactEvidenceSecrets(file.path) === file.path)
    .map(file => ({ ...file, text: redactEvidenceSecrets(file.text, "lines") }));
  const capabilities = snapshot.files.find(file => file.path === "lib/ai/workflow-capabilities.ts");
  const map = buildCodeMap(snapshot.files, { workflows: codeWorkflowNames(capabilities?.text ?? "") });
  const { commits } = await readCodeCommits(git, snapshot.commit, { cursor: input.cursor, backfill: input.target.backfill, quickTest: input.quickTest });
  return collectCodeBatch({ ...input, processed: input.snapshotCommit === snapshot.commit ? input.processed : [],
    changeOffset: input.snapshotCommit === snapshot.commit ? input.changeOffset : 0 }, { git, signal, snapshot, map, commits });
}

export async function collectCodeBatch(input: CodeCollectInput, { git, signal, snapshot, map, commits }: {
  git: CodeGit; signal?: AbortSignal; snapshot: CodeSnapshot; map: CodeMap; commits: RawCommit[];
}): Promise<CodeBatch> {
  const touched = new Set<string>();
  const newest = new Map<string, number>();
  commits.forEach((commit, index) => { for (const file of commit.files) { touched.add(file.path); if (!newest.has(file.path)) newest.set(file.path, index); } });
  const rank = (key: string) => Math.min(...(map.features.get(key)!.files.map(f => newest.get(f.path) ?? Infinity)));
  const positions = input.quickTest ? {} : input.positions;
  const touchedFeatures = [...map.features.values()].filter(feature => !input.quickTest || feature.files.some(file => touched.has(file.path)))
    .sort((a, b) => rank(a.key) - rank(b.key) || (a.key < b.key ? -1 : 1));
  const processed = new Set(input.processed ?? []);
  const pending = touchedFeatures.filter(feature => !processed.has(feature.key) &&
    (positions[feature.key] !== feature.fingerprint || feature.files.some(file => touched.has(file.path))));
  const removed = input.quickTest ? [] : Object.keys(input.positions).filter(key => !map.features.has(key)).slice(0, 60);
  const batch: CodeFeature[] = [];
  const reported: Record<string, string> = {};
  let bytes = 0;
  let redactions = 0;
  const hunkCache = new Map<string, Awaited<ReturnType<typeof readHunks>>>();
  let hunkCommits = 0;
  async function summarize(commit: RawCommit, changed: RawCommit["files"]): Promise<CodeCommit> {
    let hunks = hunkCache.get(commit.sha);
    if (!hunks && hunkCommits < 60) {
      hunks = await readHunks(git, commit.sha, commit.files.map(file => file.path).filter(path => map.files.has(path)), map, snapshot);
      hunkCache.set(commit.sha, hunks);
      hunkCommits++;
    }
    const symbols = new Set<string>();
    const snippet: string[] = [];
    for (const file of changed) {
      for (const name of hunks?.symbols.get(file.path) ?? []) symbols.add(name);
      const shown = hunks?.snippets.get(file.path)?.slice(0, 2);
      if (shown?.length && snippet.length < 4) snippet.push(`${file.path}: ${shown.join(" | ")}`);
    }
    const subject = redactConversation(commit.subject);
    const excerpt = redactConversation(snippet.join("\n"));
    redactions += subject.redactions + excerpt.redactions;
    return {
      sha: commit.sha, at: commit.at, subject: subject.text.slice(0, 200), paths: changed.map(file => file.path).slice(0, 12),
      added: changed.reduce((n, file) => n + file.added, 0), removed: changed.reduce((n, file) => n + file.removed, 0), symbols: [...symbols].slice(0, 8),
      ...(excerpt.text ? { hunks: excerpt.text.replaceAll("\n", " | ").slice(0, 700) } : {}),
    };
  }
  const changes: CodeChange[] = [];
  let changeBytes = 0;
  let changeOffset = Math.min(input.changeOffset ?? 0, commits.length);
  for (const commit of commits.slice().reverse().slice(changeOffset, changeOffset + 36)) {
    signal?.throwIfAborted();
    const changed = commit.files.filter(file => isCodeSourcePath(file.path) && redactEvidenceSecrets(file.path) === file.path);
    const affected = [...new Set(changed.flatMap(file => map.fileFeatures.get(file.path) ?? []))].slice(0, 35);
    const change = { ...await summarize(commit, changed), affected };
    if (input.quickTest) {
      // Preserve every commit in the quick-test window under the result cap.
      const perCommit = Math.floor(MAX_CHANGE_BYTES / QUICK_TEST_COMMITS) - 16;
      while (Buffer.byteLength(JSON.stringify(change)) > perCommit && change.affected.length) change.affected.pop();
      if (Buffer.byteLength(JSON.stringify(change)) > perCommit) delete change.hunks;
      while (Buffer.byteLength(JSON.stringify(change)) > perCommit && change.paths.length) change.paths.pop();
      if (Buffer.byteLength(JSON.stringify(change)) > perCommit) {
        change.symbols = [];
        change.subject = change.subject.slice(0, 100);
      }
    }
    const size = Buffer.byteLength(JSON.stringify(change));
    if (changes.length && changeBytes + size > MAX_CHANGE_BYTES) break;
    changes.push(change);
    changeBytes += size;
    changeOffset++;
  }
  const changesRemain = changeOffset < commits.length;
  for (const feature of pending) {
    if (batch.length >= MAX_BATCH_FEATURES) break;
    signal?.throwIfAborted();
    const paths = new Set(feature.files.map(file => file.path));
    const history: CodeCommit[] = [];
    for (const commit of commits) {
      if (history.length >= 12) break;
      const changed = commit.files.filter(file => paths.has(file.path));
      if (changed.length) history.push(await summarize(commit, changed));
    }
    const digest = renderDigest(feature, history, { sha: snapshot.commit, date: snapshot.committedAt.slice(0, 10) });
    redactions += digest.redactions;
    const item: CodeFeature = { ...feature, history, digest: digest.text };
    const size = Buffer.byteLength(JSON.stringify(item));
    if (batch.length && bytes + size > MAX_BATCH_BYTES) break;
    batch.push(item);
    reported[feature.key] = feature.fingerprint;
    bytes += size;
  }
  const remaining = pending.length - batch.length;
  const readSoFar = touchedFeatures.length - remaining;
  const progress = codeProgress.parse({ read: readSoFar, total: touchedFeatures.length, commitsRead: changeOffset, totalCommits: commits.length, ...(remaining || changesRemain || removed.length === 60 ? {} : { complete: true }),
    ...(input.progress?.startedAt ? { startedAt: input.progress.startedAt } : {}) });
  return codeResult.parse({
    codeChanges: true, commit: snapshot.commit, committedAt: new Date(snapshot.committedAt).toISOString(), ref: input.target.ref,
    features: batch, removed, positions: codePositions.parse(reported), changes, changeOffset, more: remaining > 0 || changesRemain || removed.length === 60, progress,
    stats: { pages: map.stats.pages, apiRoutes: map.stats.apiRoutes, features: map.features.size, functions: map.stats.functions, commits: commits.length, bytes: bytes + changeBytes, redactions, files: map.stats.files },
  });
}

export const codeWorkflowNames = (source: string) => [...new Set([...source.matchAll(/^\s*([a-z][a-z0-9_]+):\s*\{\s*family:/gm)].map(match => match[1]))];

export function createKnowledgeCodeHandler(deps: { enabled: () => boolean; repositories?: () => string[] }): StudioJobHandler {
  return async (job, { signal }) => {
    const unavailable = (message = "Allow this checkout in the authorizing Mac’s Studio repository configuration.") => new StudioJobError("knowledge_code_unavailable", message, false);
    if (!deps.enabled()) throw unavailable("Mac processing is paused.");
    let target: CodeTarget;
    try { target = readCodeTarget(job.payload); } catch { throw unavailable("Choose a checkout and a Git branch for this source."); }
    const approved = await Promise.all((deps.repositories ?? configuredKnowledgeRepositories)().map(path => realpath(path).catch(() => null)));
    const root = await realpath(target.repoPath).catch(() => null);
    if (!root || root !== target.repoPath || !approved.includes(root)) throw unavailable();
    const git = createCodeGit(root, signal);
    if ((await git(["rev-parse", "--show-toplevel"], { maxBuffer: 4096 })).trim() !== root) throw unavailable("Use the checkout’s root path.");
    const positions = codePositions.safeParse(job.payload.positions ?? {});
    const cursor = typeof job.payload.cursor === "string" && SHA.test(job.payload.cursor) ? job.payload.cursor : null;
    const progress = codeProgress.safeParse(job.payload.progress);
    const snapshotCommit = typeof job.payload.snapshotCommit === "string" ? job.payload.snapshotCommit : null;
    const changeOffset = typeof job.payload.changeOffset === "number" && Number.isSafeInteger(job.payload.changeOffset) && job.payload.changeOffset >= 0 ? job.payload.changeOffset : 0;
    const processed = Array.isArray(job.payload.processed) ? job.payload.processed.filter((key): key is string => typeof key === "string").slice(0, 4000) : [];
    return collectKnowledgeCode({ snapshotCommit, changeOffset: job.payload.quickTest === true ? 0 : changeOffset, processed: job.payload.quickTest === true ? [] : processed, target: { ...target, repoPath: root }, positions: positions.success ? positions.data : {}, cursor,
      quickTest: job.payload.quickTest === true, progress: progress.success ? progress.data : null }, { git, root, signal }) as unknown as Record<string, unknown>;
  };
}
