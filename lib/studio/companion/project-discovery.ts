import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";

export interface ProjectCandidate { path: string; name: string; lastActiveAt: string; githubRepo?: string }
const git = promisify(execFile);
export const MAX_PROJECT_CANDIDATES = 30;
const COMMON_ROOTS = ["Projects", "Developer", "code", "src"];
const SKIP = new Set(["node_modules", "Library", "Applications", "Movies", "Music", "Pictures", "Public", "Downloads", "Desktop", "Documents", ".Trash"]);
const MAX_DIRS = 1500;

const isDir = async (path: string) => (await stat(path).catch(() => null))?.isDirectory() === true;
const mtime = async (path: string) => (await stat(path).catch(() => null))?.mtimeMs ?? 0;

/** A main worktree has a `.git` directory. A linked worktree has a `.git` file and is never offered. */
async function mainRoot(path: string): Promise<string | null> {
  const info = await stat(join(path, ".git")).catch(() => null);
  if (info?.isDirectory()) return path;
  if (info?.isFile()) {
    const pointer = (await readFile(join(path, ".git"), "utf8").catch(() => "")).match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
    const match = pointer?.match(/^(.*)\/\.git\/worktrees\/[^/]+$/);
    if (match && isAbsolute(match[1]) && (await stat(join(match[1], ".git")).catch(() => null))?.isDirectory()) return match[1];
  }
  return null;
}

async function gitActivity(root: string) {
  return Math.max(await mtime(join(root, ".git", "HEAD")), await mtime(join(root, ".git", "index")), await mtime(join(root, ".git", "logs", "HEAD")));
}

async function scan(root: string, depth: number, found: Map<string, number>, budget: { dirs: number; until: number }) {
  if (depth < 0 || budget.dirs <= 0 || Date.now() > budget.until) return;
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (budget.dirs <= 0 || Date.now() > budget.until) return;
    if (!entry.isDirectory() || entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
    budget.dirs--;
    const path = join(root, entry.name);
    const top = await mainRoot(path);
    if (top === path) found.set(path, Math.max(found.get(path) ?? 0, await gitActivity(path)));
    else if (!top) await scan(path, depth - 1, found, budget);
  }
}

async function firstCwd(file: string): Promise<string | null> {
  const handle = await open(file, "r").catch(() => null);
  if (!handle) return null;
  try {
    const buffer = Buffer.alloc(96 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    for (const line of buffer.subarray(0, bytesRead).toString("utf8").split("\n").slice(0, 40)) {
      try {
        const row = JSON.parse(line) as { cwd?: unknown; payload?: { cwd?: unknown } };
        const cwd = typeof row.cwd === "string" ? row.cwd : typeof row.payload?.cwd === "string" ? row.payload.cwd : null;
        if (cwd && isAbsolute(cwd)) return cwd;
      } catch { /* partial or oversized line */ }
    }
  } finally { await handle.close(); }
  return null;
}

/** Working directories named by recent Claude Code and Codex transcripts. Only the path and file time leave this function. */
async function transcriptWorkdirs(home: string, budget: { until: number }) {
  const found = new Map<string, number>();
  const note = async (file: string) => {
    const at = await mtime(file);
    const cwd = at ? await firstCwd(file) : null;
    if (cwd) found.set(cwd, Math.max(found.get(cwd) ?? 0, at));
  };
  const claude = join(home, ".claude", "projects");
  for (const dir of (await readdir(claude, { withFileTypes: true }).catch(() => [])).filter(e => e.isDirectory()).slice(0, 300)) {
    if (Date.now() > budget.until) break;
    const files = (await readdir(join(claude, dir.name)).catch(() => [])).filter(name => name.endsWith(".jsonl"));
    const dated = await Promise.all(files.slice(0, 200).map(async name => ({ name, at: await mtime(join(claude, dir.name, name)) })));
    const newest = dated.sort((a, b) => b.at - a.at)[0];
    if (newest) await note(join(claude, dir.name, newest.name));
  }
  const codex = join(home, ".codex", "sessions");
  const recent: Array<{ file: string; at: number }> = [];
  for (const year of (await readdir(codex).catch(() => [])).filter(n => /^\d{4}$/.test(n)).sort().slice(-2)) {
    for (const month of (await readdir(join(codex, year)).catch(() => [])).filter(n => /^\d{2}$/.test(n)).sort().slice(-2)) {
      for (const day of (await readdir(join(codex, year, month)).catch(() => [])).filter(n => /^\d{2}$/.test(n)).sort().slice(-10)) {
        for (const name of (await readdir(join(codex, year, month, day)).catch(() => [])).filter(n => n.endsWith(".jsonl")).slice(0, 60)) {
          recent.push({ file: join(codex, year, month, day, name), at: 0 });
        }
      }
    }
  }
  for (const { file } of recent.slice(-200)) { if (Date.now() > budget.until) break; await note(file); }
  return found;
}

/** Report only the GitHub owner and repository, never a remote URL or credentials. */
async function githubOrigin(path: string) {
  const result = await git("git", ["-C", path, "config", "--local", "--get", "remote.origin.url"], { timeout: 1000, maxBuffer: 4096 }).catch(() => null);
  const remote = result?.stdout.trim() ?? "";
  return /^(?:https:\/\/(?:[^/@\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}?)(?:\.git)?$/i.exec(remote)?.[1];
}

/** Candidate Git checkout roots (main worktrees only). Bounded in directories visited and time, and never reads transcript content. */
export async function discoverProjectCandidates(options: { home?: string; timeoutMs?: number; allowedCheckouts?: readonly string[] } = {}): Promise<ProjectCandidate[]> {
  const home = await realpath(options.home ?? homedir()).catch(() => null);
  if (!home) return [];
  const until = Date.now() + (options.timeoutMs ?? 2500);
  const budget = { dirs: MAX_DIRS, until };
  const found = new Map<string, number>();
  for (const name of COMMON_ROOTS) {
    const root = join(home, name);
    if (await isDir(root)) await scan(root, 1, found, budget);
  }
  // Home itself, depth two: ~/x and ~/x/y.
  await scan(home, 1, found, budget);
  for (const [cwd, at] of await transcriptWorkdirs(home, { until: until + 1500 })) {
    let dir = cwd;
    for (let i = 0; i < 12; i++) {
      const top = await mainRoot(dir);
      if (top) { const real = await realpath(top).catch(() => top); found.set(real, Math.max(found.get(real) ?? 0, at, await gitActivity(real))); break; }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  const candidates = [...found].filter(([path]) => path !== home && path.length <= 120 && !/[\x00-\x1f\x7f]/.test(path))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_PROJECT_CANDIDATES)
    .map(([path, at]) => ({ path, name: basename(path), lastActiveAt: new Date(at || 0).toISOString() }));
  const allowed = new Set(options.allowedCheckouts?.map(path => path.replace(/\/+$/, "")));
  return Promise.all(candidates.map(async candidate => {
    const githubRepo = allowed.has(candidate.path) ? await githubOrigin(candidate.path) : undefined;
    return githubRepo ? { ...candidate, githubRepo } : candidate;
  }));
}
