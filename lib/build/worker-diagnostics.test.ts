import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as contract from "./contract";
import * as experience from "./experience";
import * as scanner from "./scanner";
import { workerMode } from "./worker-diagnostics";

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
  env?: NodeJS.ProcessEnv; status?: string; remote?: string; moved?: boolean; missingT3?: boolean;
  scriptPath?: string; altered?: boolean; revision?: string; index?: string; fail?: "network" | "response" | "head";
};

// Exercise the real CLI entry and diagnostics with no ambient process, credentials, timers or network.
// Record even a forbidden call that is caught and suppressed by the code under test.
async function run(args: string[], fixture: Fixture = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const output: string[] = [], forbidden: string[] = [];
  const deny = (name: string) => { forbidden.push(name); throw new Error(secret); };
  const env = { HOME: "/Users/fixture", BUILD_CHECKOUT: root, BUILD_ORIGIN: "http://localhost:3000", BUILD_WORKER_SECRET: secret,
    BUILD_CLI_REVIEW: "1", BUILD_CLI_IMPLEMENTATION: "1", ...fixture.env };
  const process = { argv: ["node", fixture.scriptPath ?? script, ...args], env, exitCode: 0, exit: () => deny("exit") };
  const files = new Map([[script, "worker"], [root + "/app/page.tsx", fixture.altered ? "changed" : source], [root + "/lib/util.ts", "util"]]);
  let scanned = false;
  function git(command: string, args: string[], options: { env: NodeJS.ProcessEnv }) {
    if (command !== "git" || options.env.BUILD_WORKER_SECRET || options.env.GIT_ALLOW_PROTOCOL !== "") return deny(command);
    const prefix = "--no-optional-locks -c core.fsmonitor=false -c core.hooksPath=/dev/null ";
    if (!args.join(" ").startsWith(prefix)) return deny("unsafe git");
    const operation = args.join(" ").slice(prefix.length);
    switch (operation) {
      case "rev-parse --show-toplevel": return root;
      case "rev-parse --verify HEAD^{commit}": return scanned && fixture.moved ? "b".repeat(40) : fixture.revision ?? head;
      case `rev-parse --verify ${head}:scripts/build-worker.ts`: return blob("worker");
      case "remote get-url origin": return fixture.remote ?? "git@github.com:substo/estio.git";
      case "status --porcelain=v1 --untracked-files=all --ignore-submodules=none": return fixture.status ?? "";
      case "ls-files -v -z": return fixture.index ?? "H app/page.tsx\0";
      case `ls-tree -rz ${head} -- app components lib`:
        scanned = true;
        return [`100644 blob ${blob(source)}\tapp/page.tsx`, `100644 blob ${blob("util")}\tlib/util.ts`, ""].join("\0");
      default: return deny(operation);
    }
  }
  const fakeFs = {
    constants, realpathSync: (file: string) => file, statSync: () => ({ isFile: () => true }),
    accessSync: (file: string) => { if (fixture.missingT3 && file.includes(".t3/")) throw new Error(secret); },
    readFileSync: (file: string) => Buffer.from(files.get(file) ?? deny(file)),
    mkdirSync: () => deny("mkdir"), writeFileSync: () => deny("write"),
  };
  const dependencies: Record<string, unknown> = {
    "node:fs": fakeFs, "node:os": { tmpdir: () => "/tmp" }, "node:path": path, "node:crypto": { createHash },
    "node:child_process": { execFileSync: git }, "./contract": contract, "./experience": experience, "./scanner": scanner,
  };
  const globals = {
    process, Buffer, URL, AbortSignal,
    console: { log: (value: string) => output.push(value), error: (value: string) => output.push(value) },
    require: (name: string) => dependencies[name] ?? new Proxy({}, { get: (_, method) => () => deny(`${name}.${String(method)}`) }),
    setTimeout: () => deny("timer"), setInterval: () => deny("timer"),
    fetch: async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), init });
      if (fixture.fail === "network") throw new Error(secret);
      return Response.json({ head: fixture.fail === "head" ? "b".repeat(40) : head, changed: 0, error: secret,
        paused: false, job: { id: secret }, talks: [{ id: secret }] }, { status: fixture.fail === "response" ? 403 : 200 });
    },
  };
  const exports = {};
  vm.runInNewContext(diagnostics, { ...globals, exports });
  dependencies["../lib/build/worker-diagnostics"] = exports;
  await vm.runInNewContext(entry, { ...globals, exports: {} });
  assert.deepEqual(forbidden, []);
  assert.equal(output.length, 1);
  assert.ok(!output[0].includes(secret) && !output[0].includes(root));
  return { calls, code: process.exitCode, report: process.exitCode === 2 ? null : JSON.parse(output[0]) };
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
