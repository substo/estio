import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { constants, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as contract from "./contract";
import * as experience from "./experience";
import * as scanner from "./scanner";
import { workerStorage } from "./worker-storage";
import { workerMode } from "./worker-diagnostics";
import * as receipts from "./watch-receipts";

const root = "/Users/fixture/Projects/Estio";
const head = "a".repeat(40);
const secret = "PRIVATE-CREDENTIAL-".repeat(3);
const script = root + "/scripts/build-worker.ts";
const source = `import "@/lib/util"; export default "${secret}";`;
const blob = (s: string) => createHash("sha1").update(`blob ${Buffer.byteLength(s)}\0${s}`).digest("hex");
const compile = (file: string) => ts.transpileModule(readFileSync(file, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const entry = compile("scripts/build-worker.ts");
const diagnostics = compile("lib/build/worker-diagnostics.ts");

type Fixture = {
  env?: Partial<NodeJS.ProcessEnv>; status?: string; remote?: string; moved?: boolean; missingT3?: boolean;
  scriptPath?: string; altered?: boolean; revision?: string; index?: string; fail?: "network" | "response" | "head";
  repo?: string; tree?: string; branch?: string; paused?: boolean; cycles?: number; afterSend?: boolean;
  results?: unknown[]; missingOnCycle?: number; movedOnPoll?: boolean;
  watch?: unknown[]; watchFailure?: string; watchSummary?: string;
};

// Exercise the real CLI entry and diagnostics with no ambient process, credentials, timers or network.
// Record even a forbidden call that is caught and suppressed by the code under test.
async function run(args: string[], fixture: Fixture = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const output: string[] = [], forbidden: string[] = [];
  const checked: string[] = [];
  const deny = (name: string) => { forbidden.push(name); throw new Error(secret); };
  const execution = args[0] === "--once" || !args.length;
  const env = { HOME: "/Users/fixture", BUILD_CHECKOUT: root, REVIEWED_HEAD: head, BUILD_ORIGIN: "http://localhost:3000", BUILD_WORKER_SECRET: secret,
    BUILD_CLI_REVIEW: "1", BUILD_CLI_IMPLEMENTATION: "1", ...fixture.env };
  const process = { argv: ["node", fixture.scriptPath ?? script, ...args], env, exitCode: 0,
    exit: (code: number) => execution ? process.exitCode = code : deny("exit") };
  const files = new Map([[script, "worker"], [root + "/app/page.tsx", fixture.altered ? "changed" : source], [root + "/lib/util.ts", "util"]]);
  let scanned = 0, submitted = 0, reads = 0, cycles = 0;
  const remote = fixture.remote ?? "git@github.com:substo/estio.git";
  const local = (file: string) => {
    if (!fixture.repo || !file.startsWith(root + "/") && file !== root || path.normalize(file) !== file) return deny(file);
    return fixture.repo + file.slice(root.length);
  };
  function git(command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) {
    if (!args.length) return deny(command);
    if (fixture.cycles && args[0] === "ls-remote") return head; // Independent release loop, fake Git only.
    if (command !== "git" || options.env.BUILD_WORKER_SECRET || options.env.GIT_ALLOW_PROTOCOL !== "") return deny(command);
    const prefix = "--no-optional-locks -c core.fsmonitor=false -c core.hooksPath=/dev/null ";
    if (!args.join(" ").startsWith(prefix)) return deny("unsafe git");
    const operation = args.join(" ").slice(prefix.length);
    if (fixture.repo) {
      if (options.cwd !== root || !/^(rev-parse|config|remote get-url|status|ls-files|ls-tree|symbolic-ref) /.test(operation)) return deny(operation);
      const value = execFileSync("git", args, { ...options, cwd: fixture.repo, encoding: "utf8" });
      return operation === "rev-parse --show-toplevel" && value.trim() === fixture.repo ? root : value;
    }
    switch (operation) {
      case "rev-parse --show-toplevel": return root;
      case "rev-parse --verify HEAD^{commit}":
        if (scanned && fixture.moved || submitted && fixture.afterSend || calls.length && fixture.movedOnPoll) return "b".repeat(40);
        return fixture.revision ?? head;
      case "symbolic-ref HEAD": return fixture.branch ?? "refs/heads/release/studio-go-live";
      case "config --type=bool --default=false --get core.sparseCheckout": return "false";
      case `rev-parse --verify ${head}:scripts/build-worker.ts`: return blob("worker");
      case "config --null --get-all remote.origin.url": return remote + "\0";
      case "remote get-url --all origin": return remote;
      case "status --porcelain=v1 --untracked-files=all --ignore-submodules=none": return fixture.status ?? "";
      case "ls-files -v -z": return fixture.index ?? "H app/page.tsx\0H lib/util.ts\0";
      case `ls-tree -rz ${head} -- app components lib`:
        scanned++;
        return fixture.tree ?? [`100644 blob ${blob(source)}\tapp/page.tsx`, `100644 blob ${blob("util")}\tlib/util.ts`, ""].join("\0");
      default: return deny(operation);
    }
  }
  const fakeFs = {
    constants, realpathSync: (file: string) => fixture.repo ? root + realpathSync(local(file)).slice(fixture.repo.length) : file,
    statSync: (file: string) => fixture.repo && file.startsWith(root) ? statSync(local(file)) : { isFile: () => true },
    accessSync: (file: string) => { if (fixture.missingT3 && file.includes(".t3/")) throw new Error(secret); },
    readFileSync: (file: string) => {
      if (execution && file.includes("/.t3/")) throw new Error("No catalog");
      if (file !== script) reads++;
      if (file.endsWith("/app/page.tsx") && fixture.missingOnCycle === scanned) throw new Error(secret);
      return fixture.repo ? readFileSync(local(file)) : Buffer.from(files.get(file) ?? deny(file));
    },
    existsSync: () => false, mkdirSync: () => execution || deny("mkdir"), writeFileSync: () => deny("write"),
  };
  const dependencies: Record<string, unknown> = {
    "node:fs": fakeFs, "node:os": { tmpdir: () => "/tmp" }, "node:path": path, "node:crypto": { createHash },
    "node:child_process": { execFileSync: git }, "./contract": contract, "./experience": experience, "./scanner": scanner,
    "../lib/build/worker-storage": { workerStorage: (settings: NodeJS.ProcessEnv) => execution ? workerStorage(settings) : deny("worker storage") },
    "../lib/build/playbook": { guidanceFiles: [], skillsDir: ".agents/skills" },
    "../lib/build/watch-receipts": receipts,
    "../lib/build/watch": { checkGithub: async (...args: string[]) => {
      checked.push(...args);
      return checked.length === 1 ? { latest: "new", summary: fixture.watchSummary ?? "Checked" } : { summary: "Unavailable" };
    } },
    "../lib/studio/companion/native-usage": { readNativeUsage: () => fixture.cycles ? new Promise(() => {}) : deny("usage") },
  };
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  const log = (...args: unknown[]) => output.push(args.map(v => typeof v === "string" ? v : JSON.stringify(v)).join(" "));
  const globals = {
    process, Buffer, URL, AbortSignal,
    console: { log, error: log },
    require: (name: string) => dependencies[name] ?? new Proxy({}, { get: (_, method) => () => deny(`${name}.${String(method)}`) }),
    setTimeout: (next: () => void, delay: number) => {
      if (!fixture.cycles || delay !== 15000) return deny("timer");
      if (++cycles === fixture.cycles) finish(); else next();
    }, setInterval: () => deny("timer"),
    fetch: async (url: URL, init: RequestInit) => {
      const { action } = JSON.parse(String(init.body));
      if (fixture.cycles && ["talk-poll", "release-candidate"].includes(action)) return new Promise(() => {});
      calls.push({ url: String(url), init });
      if (execution && action === "poll") return Response.json({ paused: !!fixture.paused, watch: fixture.watch ?? [] });
      if (execution && action === "watch-report") {
        if (fixture.watchFailure) throw new Error(fixture.watchFailure);
        return Response.json({ ok: true });
      }
      if (execution && ["docs", "claim"].includes(action)) return Response.json({});
      if (action !== "reconcile") return deny(action);
      const result = fixture.results?.[submitted];
      submitted++;
      if (fixture.fail === "network") throw new Error(secret);
      if (result !== undefined) return Response.json(result);
      return Response.json({ head: fixture.fail === "head" ? "b".repeat(40) : env.REVIEWED_HEAD, changed: 0,
        error: fixture.fail === "response" ? secret : undefined, detail: secret,
        paused: false, job: { id: secret }, talks: [{ id: secret }] }, { status: fixture.fail === "response" ? 403 : 200 });
    },
  };
  const exports = {};
  vm.runInNewContext(diagnostics, { ...globals, exports });
  dependencies["../lib/build/worker-diagnostics"] = exports;
  const completion = vm.runInNewContext(entry, { ...globals, exports: {} });
  await (fixture.cycles ? Promise.race([finished, completion]) : completion);
  assert.deepEqual(forbidden, []);
  if (!execution) assert.equal(output.length, 1);
  assert.ok(output.every(line => !line.includes(secret) && !line.includes(root)));
  const bodies = calls.map(call => JSON.parse(String(call.init.body)));
  return { calls, bodies, actions: bodies.map(body => body.action), scanned, reads, code: process.exitCode, checked, output,
    report: execution || process.exitCode === 2 ? null : JSON.parse(output[0]) };
}

test("only the original no-argument loop and --once select execution; malformed combinations fail closed", async () => {
  assert.deepEqual(workerMode([]), { mode: "loop" });
  assert.deepEqual(workerMode(["--once"]), { mode: "once" });
  for (const flags of [["--once", "--inventory"], ["--preflight", "--once"], ["--apply"], ["--inventory", "--apply"],
    ["--inventory", "--apply", "HEAD"], ["--inventory", "--dry-run", "--apply", head], ["--inventroy"]]) {
    const result = await run(flags);
    assert.equal(result.code, 2);
    assert.equal(result.calls.length, 0);
  }
});

test("preflight checks local prerequisites only, even with both execution opt-ins", async () => {
  const { calls, report, code } = await run(["--preflight"]);
  assert.equal(code, 0);
  assert.equal(report.head, head);
  assert.equal(report.ok, true);
  assert.deepEqual(calls, []);
  for (const fixture of [{ missingT3: true }, { env: { BUILD_CHECKOUT: "/private/tmp/old" } },
    { env: { BUILD_CHECKOUT: "/Users/fixture/.t3/worktrees/task" } }, { env: { BUILD_WORKER_ID: "bad id" } },
    { env: { BUILD_CHECKPOINT_DIR: "relative" } }, { env: { BUILD_CLI_REVIEW: "yes" } }, { env: { BUILD_WORKER_SECRET: "short" } },
    { scriptPath: "/tmp/old.ts" }, { remote: `https://${secret}@github.com/substo/estio.git` }]) {
    const failure = await run(["--preflight"], fixture);
    assert.equal(failure.code, 1);
    assert.deepEqual(failure.calls, []);
  }
});

test("inventory defaults to a local, repeatable dry run even without T3 or a credential", async () => {
  for (const args of [["--inventory"], ["--inventory", "--dry-run"]]) {
    const { calls, report, code } = await run(args, { missingT3: true, env: { BUILD_WORKER_SECRET: undefined } });
    assert.equal(code, 0);
    assert.deepEqual(calls, []);
    assert.deepEqual([report.dryRun, report.files, report.imports, report.pages, report.head], [true, 2, 1, 1, head]);
  }
});

const apply = ["--inventory", "--apply", head];
test("apply sends only one pinned reconcile, never follows redirects or acts on returned work", async () => {
  const { calls, report, code } = await run(apply);
  assert.equal(code, 0);
  assert.equal(report.changed, 0);
  assert.equal(calls.length, 1);
  const [{ url, init }] = calls;
  assert.equal(url, "http://localhost:3000/api/build/worker");
  assert.equal(init.redirect, "error");
  assert.equal(init.method, "POST");
  assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${secret}`);
  const body = JSON.parse(String(init.body));
  assert.deepEqual(Object.keys(body), ["action", "scan"]);
  assert.equal(body.action, "reconcile");
  assert.equal(scanner.scanSpec.parse(body.scan).head, head);
  assert.ok(!String(init.body).includes(secret));
});

test("invalid origins, credentials, revision drift, dirty or incomplete source block writes", async () => {
  for (const origin of ["http://estio.co", "https://example.test", "file://localhost", "https://estio.co/?", "https://estio.co/path",
    `https://${secret}@estio.co`, `https://estio.co/#${secret}`]) {
    const result = await run(apply, { env: { BUILD_ORIGIN: origin } });
    assert.equal(result.code, 1);
    assert.deepEqual(result.calls, []);
  }
  for (const fixture of [{ status: "?? " + secret }, { status: "M  app/page.tsx" }, { altered: true }, { moved: true },
    { revision: secret }, { index: "S app/page.tsx" }, { index: "h app/page.tsx" },
    { remote: "git@github.com:other/repo" }, { env: { BUILD_WORKER_SECRET: "" } }, { scriptPath: "/tmp/worker.ts" }]) {
    const result = await run(apply, fixture);
    assert.equal(result.code, 1);
    assert.deepEqual(result.calls, []);
  }
  const stale = await run(["--inventory", "--apply", "b".repeat(40)]);
  assert.equal(stale.code, 1);
  assert.deepEqual(stale.calls, []);
});

test("failed, uncertain and mismatched responses never retry or log private data", async () => {
  for (const fail of ["network", "response", "head"] as const) {
    const { calls, code, report } = await run(apply, { fail });
    assert.equal(code, 1);
    assert.equal(report.error, "reconcile-unconfirmed");
    assert.equal(calls.length, 1);
  }
});

test("--once submits the diagnostic snapshot once, honors pause and preserves the local claim flags", async () => {
  const diagnostic = await run(apply);
  const once = await run(["--once"], { env: { BUILD_CLI_REVIEW: "0" } });
  assert.equal(once.code, 0);
  assert.deepEqual(once.actions, ["poll", "docs", "reconcile", "claim"]);
  assert.deepEqual(once.bodies[2], diagnostic.bodies[0]);
  assert.deepEqual(once.bodies[3], { action: "claim", workerId: "mac-build", review: false, implementation: true });
  assert.equal(once.calls[2].init.redirect, "error");
  assert.deepEqual([once.scanned, once.reads], [1, 2]);
  const paused = await run(["--once"], { paused: true });
  assert.deepEqual(paused.actions, ["poll", "docs", "reconcile"]);
});

test("paused worker returns each receipt only to the server and rejects unbound checks before looking up a URL", async () => {
  const watch = ["a", "b"].map(id => ({ id, revision: 3, url: "https://github.com/fixture/" + id,
    receipt: "watch-v1-12345678-0000-4000-8000-" + id.repeat(12) }));
  const result = await run(["--once"], { paused: true, watch });
  assert.deepEqual(result.actions, ["poll", "watch-report", "docs", "reconcile"]);
  assert.equal(result.bodies[0].watchProtocol, receipts.watchProtocol);
  assert.deepEqual(result.checked, watch.map(item => item.url));
  assert.deepEqual(result.bodies[1], { action: "watch-report", workerId: "mac-build", results: [
    { ...watch[0], latest: "new", summary: "Checked" }, { ...watch[1], summary: "Unavailable" },
  ] });
  for (const bad of [[{ id: "old", url: watch[0].url }], [watch[0], watch[0]], [watch[0], { ...watch[1], receipt: "old" }]]) {
    const invalid = await run(["--once"], { watch: bad });
    assert.deepEqual(invalid.actions, ["poll"]);
    assert.deepEqual(invalid.checked, []);
    assert.equal(invalid.code, 1);
  }
  const invalidText = await run(["--once"], { paused: true, watch, watchSummary: watch[1].receipt });
  assert.deepEqual(invalidText.bodies[1].results[0], { ...watch[0], summary: "Invalid watch observation" });
  assert.deepEqual(invalidText.actions, result.actions);
  const lost = await run([], { cycles: 1, watch, watchFailure: watch[0].receipt });
  assert.deepEqual(lost.actions, ["poll", "watch-report"]);
  assert.doesNotMatch(JSON.stringify([lost.output, result.output, result.bodies.slice(2)]), /watch-v1-/);
});

test("no task claims or replacement writes from unreviewed, changed or partial sources", async () => {
  const page = `100644 blob ${blob(source)}\tapp/page.tsx\0`;
  for (const fixture of [{ env: { REVIEWED_HEAD: undefined } }, { env: { REVIEWED_HEAD: "b".repeat(40) } },
    { env: { REVIEWED_HEAD: "HEAD" } }, { branch: "refs/heads/task" }, { scriptPath: "/tmp/worker.ts" },
    { remote: "https://github.com/other/estio.git" }, { status: "?? " + secret }, { moved: true }, { altered: true },
    { index: "H app/page.tsx\0" }, { index: "S app/page.tsx\0" }, { index: "h lib/util.ts\0" },
    { tree: "" }, { tree: page }, { tree: page.slice(0, -1) }, { tree: page + page }, { tree: page + secret + "\0" }]) {
    const result = await run(["--once"], fixture);
    assert.equal(result.code, 1);
    assert.deepEqual(result.actions, []);
  }
});

test("an uncertain reply or checkout drift during the request cannot authorize a claim", async () => {
  const moved = await run(["--once"], { movedOnPoll: true });
  assert.equal(moved.code, 1);
  assert.deepEqual(moved.actions, ["poll", "docs"]);
  for (const fixture of [{ fail: "network" }, { fail: "response" }, { fail: "head" }, { afterSend: true },
    { results: [null] }, { results: [{ head }] }, { results: [{ head, changed: 0, affected: false }] },
    { results: [{ head, changed: 0, error: secret }] }, { results: [{ head, changed: 0, ok: false }] },
    ...[-1, "0", 0.1, null, Number.MAX_SAFE_INTEGER + 1].map(changed => ({ results: [{ head, changed }] }))] as Fixture[]) {
    const once = await run(["--once"], fixture);
    assert.equal(once.code, 1);
    assert.deepEqual(once.actions, ["poll", "docs", "reconcile"]);
  }
});

test("scheduled cycles cache only confirmed scans and still check every source on cache hits", async () => {
  const result = await run([], { cycles: 4, results: [{ head, changed: -1 }, { head, changed: 1, affected: 2 }], missingOnCycle: 4 });
  assert.deepEqual(result.actions, ["poll", "docs", "reconcile", "poll", "reconcile", "claim", "poll", "claim"]);
  assert.deepEqual([result.scanned, result.reads], [4, 7]);
});

function gitFixture(t: test.TestContext) {
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), "inventory-source-")));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture",
    "-c", "user.email=fixture@example.invalid", ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: repo, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0" } }).trim();
  const write = (file: string, value: string | Buffer) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), value);
  };
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "Fixture");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "release/studio-go-live");
  git("remote", "add", "origin", "git@github.com:substo/estio.git");
  write("scripts/build-worker.ts", "worker");
  write("app/page.tsx", source);
  write("app/other/page.tsx", "export default 2");
  write("lib/util.ts", "export default 1");
  write("lib/util.test.ts", "test");
  write("components/example.css", "body {}");
  const pin = commit();
  const cycle = (reviewed = pin) => run(["--once"], { repo, env: { REVIEWED_HEAD: reviewed } });
  return { repo, git, write, commit, cycle, pin };
}

test("a missing page preserves the last good map, only a reviewed committed deletion replaces it", async t => {
  const { repo, git, cycle, commit, pin } = gitFixture(t);
  const good = await cycle();
  assert.deepEqual(good.actions, ["poll", "docs", "reconcile", "claim"]);
  const scan = scanner.scanSpec.parse(good.bodies[2].scan);
  assert.equal(scan.head, pin);
  assert.deepEqual(scan.files.map(f => f.path), ["app/other/page.tsx", "app/page.tsx", "components/example.css", "lib/util.ts"]);
  assert.deepEqual(scan.files[1].imports, [scanner.sourceFileId("lib/util.ts")]);
  rmSync(path.join(repo, "app/other/page.tsx"));
  assert.deepEqual((await cycle()).actions, []);
  git("add", "-u");
  assert.deepEqual((await cycle()).actions, []);
  const deleted = commit();
  assert.deepEqual((await cycle()).actions, []);
  const reviewed = await cycle(deleted);
  assert.deepEqual(reviewed.actions, good.actions);
  assert.deepEqual(reviewed.bodies[2].scan, { head: deleted, files: scan.files.slice(1) });
  git("rm", "-q", "app/page.tsx");
  assert.deepEqual((await cycle(commit())).actions, []);
});

test("real Git rejects a second origin, hidden changes, untracked files and sparse checkout even when populated", async t => {
  const { repo, git, write, cycle } = gitFixture(t);
  const blocked = async () => assert.deepEqual((await cycle()).actions, []);
  git("remote", "set-url", "--add", "origin", "https://github.com/other/estio.git");
  await blocked();
  git("remote", "set-url", "--delete", "origin", "other");
  write("lib/extra.ts", "untracked");
  await blocked();
  rmSync(path.join(repo, "lib/extra.ts"));
  git("update-index", "--assume-unchanged", "lib/util.ts");
  write("lib/util.ts", "changed");
  await blocked();
  git("update-index", "--no-assume-unchanged", "lib/util.ts");
  git("restore", "lib/util.ts");
  git("update-index", "--skip-worktree", "app/other/page.tsx");
  await blocked();
  git("update-index", "--no-skip-worktree", "app/other/page.tsx");
  git("config", "core.sparseCheckout", "true");
  await blocked();
});

test("a reviewed commit cannot silently drop or submit unusable sources", async t => {
  const { repo, write, cycle, commit } = gitFixture(t);
  for (const value of ["", "  ", "binary\0content", Buffer.from([255])]) {
    write("lib/util.ts", value);
    const result = await cycle(commit());
    assert.equal(result.code, 1);
    assert.deepEqual(result.actions, []);
  }
  rmSync(path.join(repo, "lib/util.ts"));
  symlinkSync("../app/page.tsx", path.join(repo, "lib/util.ts"));
  assert.deepEqual((await cycle(commit())).actions, []);
});
