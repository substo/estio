import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { id } from "./contract";
import { pageRoute } from "./experience";
import { isScanSource, scanSources } from "./scanner";

const revision = /^[0-9a-f]{40}$/;
const estioRepository = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)substo\/estio(?:\.git)?$/i;
type Diagnostic = { mode: "preflight" } | { mode: "inventory"; apply?: string };

/** No unknown flag or combination may fall through to an execution-capable mode. */
export function workerMode(args: string[]): Diagnostic | { mode: "loop" | "once" } | null {
  if (!args.length) return { mode: "loop" };
  if (args.length === 1 && args[0] === "--once") return { mode: "once" };
  if (args.length === 1 && args[0] === "--preflight") return { mode: "preflight" };
  if (args[0] === "--inventory") {
    if (args.length === 1 || (args.length === 2 && args[1] === "--dry-run")) return { mode: "inventory" };
    if (args.length === 3 && args[1] === "--apply" && revision.test(args[2])) return { mode: "inventory", apply: args[2] };
  }
  return null;
}

function check(probe: () => boolean) {
  try { return probe(); } catch { return false; }
}

function readable(file: string, mode = constants.R_OK) {
  return check(() => {
    accessSync(file, mode);
    return statSync(file).isFile();
  });
}

function persistent(root: string, home: string) {
  const temporary = ["/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp", "/private/var/folders", "/var/folders",
    tmpdir(), path.join(home, ".t3/worktrees"), path.join(home, ".codex/worktrees")];
  return !temporary.some(dir => root === dir || root.startsWith(dir + path.sep));
}

// No credential inheritance, Git hooks, optional index writes, prompting or remote transport.
function localGit(cwd: string, ...args: string[]) {
  return execFileSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000, maxBuffer: 8 * 1024 * 1024,
    env: { NODE_ENV: "production", PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1" },
  });
}

function repository(root: string) {
  const configured = localGit(root, "config", "--null", "--get-all", "remote.origin.url");
  const effective = localGit(root, "remote", "get-url", "--all", "origin").replace(/\n$/, "");
  return matchesEstioOrigin(configured, effective);
}

export function matchesEstioOrigin(configured: string, effective: string) {
  return configured === effective + "\0" && estioRepository.test(effective);
}

function records(output: string) {
  if (!output.endsWith("\0") || output.includes("\uFFFD")) throw new Error("Incomplete Git listing");
  return output.slice(0, -1).split("\0");
}

function clean(root: string, head: string, sources?: Map<string, string>) {
  // Skip-worktree and assume-unchanged entries can hide edits from status.
  if (localGit(root, "config", "--type=bool", "--default=false", "--get", "core.sparseCheckout").trim() !== "false"
    || localGit(root, "status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none")) return false;
  const remaining = new Set(sources?.keys());
  for (const entry of records(localGit(root, "ls-files", "-v", "-z"))) {
    if (!entry.startsWith("H ")) return false;
    const file = entry.slice(2);
    if (sources && /^(app|components|lib)\//.test(file) && isScanSource(file) && !remaining.delete(file)) return false;
  }
  return !remaining.size && localGit(root, "rev-parse", "--verify", "HEAD^{commit}").trim() === head;
}

function verifiedFile(root: string, file: string, blob: string) {
  const absolute = path.join(root, file);
  if (realpathSync(absolute) !== absolute || !statSync(absolute).isFile()) throw new Error("Missing or linked file");
  const bytes = readFileSync(absolute);
  const digest = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  if (digest !== blob) throw new Error("Source changed during scan");
  const text = bytes.toString("utf8");
  if (!text.trim() || text.includes("\0") || !Buffer.from(text).equals(bytes)) throw new Error("Unusable source");
  return text;
}

export function pinnedScan(root: string, head: string) {
  if (!revision.test(head)) throw new Error("Missing inventory revision");
  // Enumerate the commit, never a partial worktree. A missing file must not become a map deletion.
  const tree = localGit(root, "ls-tree", "-rz", head, "--", "app", "components", "lib");
  const blobs = new Map<string, string>();
  for (const entry of records(tree)) {
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\t([\s\S]+)$/.exec(entry);
    if (!match || !/^(app|components|lib)\//.test(match[2])) throw new Error("Unsupported Git tree entry");
    const [, blob, file] = match;
    if (!isScanSource(file)) continue;
    if (blobs.has(file) || path.posix.normalize(file) !== file || /[\x00-\x1f\x7f\\]/.test(file))
      throw new Error("Invalid source path");
    blobs.set(file, blob);
  }
  const scan = scanSources(head, [...blobs.keys()], file => verifiedFile(root, file, blobs.get(file)!));
  if (!scan.files.some(file => pageRoute(file.path)) || !repository(root) || !clean(root, head, blobs))
    throw new Error("Incomplete or changed checkout");
  return scan;
}

function validOrigin(value: string) {
  const url = new URL(value);
  return (value === url.origin || value === url.origin + "/") &&
    (url.origin === "https://estio.co" || (["localhost", "127.0.0.1"].includes(url.hostname) && ["http:", "https:"].includes(url.protocol)));
}

function preflight(env: NodeJS.ProcessEnv, script: string, expected?: string) {
  const root = env.BUILD_CHECKOUT ?? "";
  const home = env.HOME ?? root;
  const origin = env.BUILD_ORIGIN ?? "";
  const secret = env.BUILD_WORKER_SECRET ?? "";
  const t3Home = env.T3CODE_HOME ?? path.join(home, ".t3");
  const t3 = env.BUILD_T3_CLI ?? path.join(home, ".t3/bin/t3");
  const checkout = check(() => path.isAbsolute(root) && realpathSync(root) === root && persistent(root, home)
    && localGit(root, "rev-parse", "--show-toplevel").trim() === root);
  let head = "";
  const commit = checkout && check(() => {
    head = localGit(root, "rev-parse", "--verify", "HEAD^{commit}").trim();
    return revision.test(head) && (expected === undefined || head === expected);
  });
  const checks = {
    checkout, commit,
    repository: checkout && check(() => repository(root)),
    clean: commit && check(() => clean(root, head)),
    script: commit && check(() => {
      const file = "scripts/build-worker.ts";
      const blob = localGit(root, "rev-parse", "--verify", `${head}:${file}`).trim();
      return path.resolve(script) === path.join(root, file) && !!verifiedFile(root, file, blob);
    }),
    origin: check(() => validOrigin(origin)),
    credential: /^[!-~]{32,}$/.test(secret),
    configuration: id.safeParse(env.BUILD_WORKER_ID ?? "mac-build").success && ["cli", "t3"].includes(env.BUILD_EXECUTOR ?? "t3")
      && [env.BUILD_CLI_REVIEW, env.BUILD_CLI_IMPLEMENTATION].every(flag => flag === undefined || flag === "0" || flag === "1")
      && [env.BUILD_CHECKPOINT_DIR, env.BUILD_DELIVERY_ROOT].every(dir => dir === undefined || path.isAbsolute(dir)),
    t3Cli: path.isAbsolute(t3) && readable(t3, constants.X_OK),
    t3Manifest: path.isAbsolute(t3Home) && readable(path.join(t3Home, "userdata/model-manifest.json")),
    t3Settings: path.isAbsolute(t3Home) && readable(path.join(t3Home, "userdata/settings.json")),
  };
  return { checks, head: commit ? head : null };
}

const maxBody = 4 * 1024 * 1024;
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

async function submitInventory(send: typeof fetch, origin: string, secret: string, head: string, body: string): Promise<number | null> {
  try {
    const response = await send(new URL("/api/build/worker", origin), {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(45_000),
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body,
    });
    if (response.ok) {
      const result = await response.json();
      if (result?.head === head && result.error == null && (result.ok === undefined || result.ok === true)
        && count(result.changed) && (result.affected === undefined || count(result.affected))
        && (result.renamed === undefined || count(result.renamed))) return result.changed;
    }
  } catch { /* The write may already have succeeded. Never log the request or the response. */ }
  return null;
}

/** One pin per process. Never infer review from a local branch, a poll response or moving HEAD. */
export function workerInventory(env: NodeJS.ProcessEnv, script: string, send = fetch) {
  const { BUILD_CHECKOUT: root, REVIEWED_HEAD: head, BUILD_ORIGIN: origin = "http://localhost:3000", BUILD_WORKER_SECRET: secret } = env;
  const settings = { ...env, BUILD_ORIGIN: origin };
  let accepted = "";
  const release = () => !!root && localGit(root, "symbolic-ref", "HEAD").trim() === "refs/heads/release/studio-go-live";
  function verify() {
    if (!head || !revision.test(head)) throw new Error("Missing reviewed inventory revision");
    const source = preflight(settings, script, head);
    const { repository, clean, script: tracked, origin, credential, configuration } = source.checks;
    if (source.head !== head || !repository || !clean || !tracked || !origin || !credential || !configuration || !check(release))
      throw new Error("Build inventory source or configuration unverified");
  }
  // Prepare all bytes before poll or docs can write. Recheck Git after those requests,
  // then again after a write. Neither recheck walks the source tree a second time.
  return function beginCycle() {
    verify();
    try {
      if (!root || !head || !secret) throw new Error();
      const scan = pinnedScan(root, head);
      const body = JSON.stringify({ action: "reconcile", scan });
      if (Buffer.byteLength(body) > maxBody || !release()) throw new Error();
      const digest = createHash("sha256").update(body).digest("hex");
      return async function refresh() {
        verify();
        if (digest === accepted) return { scan, changed: 0 };
        accepted = "";
        const changed = await submitInventory(send, origin, secret, scan.head, body);
        if (changed === null) throw new Error("Build inventory unconfirmed");
        verify();
        accepted = digest;
        return { scan, changed };
      };
    } catch {
      throw new Error("Build inventory source unverified");
    }
  };
}

/** This path owns no queue client, checkpoint, executor, release helper or timer loop. */
export async function diagnoseWorker(command: Diagnostic, env: NodeJS.ProcessEnv, script: string, send = fetch) {
  const { BUILD_CHECKOUT: root, BUILD_ORIGIN: origin = "", BUILD_WORKER_SECRET: secret = "" } = env;
  const { checks, head } = preflight(env, script);
  const report = { mode: command.mode, checks, head };
  if (command.mode === "preflight") return { ...report, ok: Object.values(checks).every(Boolean) };

  const dryRun = !command.apply;
  const base = { ...report, dryRun };
  if (!root || !head || !checks.repository || !checks.clean || !checks.script) return { ...base, ok: false, error: "source" };
  if (!dryRun && (!checks.configuration || !checks.credential || !checks.origin || command.apply !== head)) return { ...base, ok: false, error: "target" };
  let scan: ReturnType<typeof pinnedScan>;
  try { scan = pinnedScan(root, head); } catch { return { ...base, ok: false, error: "scan" }; }
  const summary = { ...base, files: scan.files.length, pages: scan.files.filter(file => pageRoute(file.path)).length,
    imports: scan.files.reduce((sum, file) => sum + file.imports.length, 0), uncertain: scan.files.filter(file => file.uncertain).length };
  const body = JSON.stringify({ action: "reconcile", scan });
  if (Buffer.byteLength(body) > maxBody) return { ...summary, ok: false, error: "size" };
  if (dryRun) return { ...summary, ok: true };

  const changed = await submitInventory(send, origin, secret, head, body);
  if (changed !== null) return { ...summary, ok: true, changed };
  return { ...summary, ok: false, error: "reconcile-unconfirmed" };
}

// Share the isolated, read-only Git probes with the offline Talk verifier.
export { localGit, repository as isPilotRepository };
