import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { adoptDelivery, prepareDelivery, verifyDelivery } from "./delivery";
import { inventoryRepository } from "./inventory-evidence";
import * as watchReceipts from "./watch-receipts";
import { approvalPath, jobStorage, privateDirectory, readApproval, readPrivateJson, workerStorage, writePrivateJson } from "./worker-storage";

function fixture(t: TestContext) {
  const HOME = mkdtempSync(path.join(realpathSync(tmpdir()), "build-storage-"));
  t.after(() => rmSync(HOME, { recursive: true, force: true }));
  return { HOME, BUILD_CHECKPOINT_DIR: path.join(HOME, "custom checkpoints"), BUILD_DELIVERY_ROOT: path.join(HOME, "custom delivery") };
}
const job = "same:job";
const deliveryId = createHash("sha256").update(job).digest("hex");
const action = randomUUID();
const pilot = { projectId: "estio-pilot", repository: inventoryRepository };
const approval = (scope: string) => ({ scope, actionId: action, files: ["a"], blobs: [{ file: "a", blob: null }] });

test("one trusted binding per scope, stable across restarts, independent of request and worker fields", t => {
  const env = fixture(t);
  const a = workerStorage(env);
  const unrelated = { ...env, BUILD_PROJECT_ID: "other", BUILD_REPOSITORY_ID: "other", BUILD_WORKER_ID: "other", REVIEWED_HEAD: "new" };
  assert.deepEqual(workerStorage(unrelated), a);
  assert.deepEqual(workerStorage(env, pilot), a);
  const defaults = workerStorage({ HOME: env.HOME });
  assert.equal(defaults.checkpointBase, path.join(env.HOME, ".estio-build"));
  assert.equal(defaults.deliveryBase, path.join(defaults.checkpointBase, "delivery"));
  const scopes = [a, workerStorage(env, { ...pilot, projectId: "other" }),
    workerStorage(env, { ...pilot, repository: { ...inventoryRepository, id: "other" } }),
    workerStorage(env, { ...pilot, repository: { ...inventoryRepository, identity: "other" } })];
  assert.equal(new Set(scopes.map(s => s.scope)).size, scopes.length);
  const attemptId = randomUUID();
  for (const storage of scopes) {
    assert.equal(path.dirname(storage.checkpointDir), env.BUILD_CHECKPOINT_DIR);
    assert.equal(path.dirname(storage.deliveryRoot), env.BUILD_DELIVERY_ROOT);
    const files = jobStorage(storage, job);
    assert.equal(path.basename(files.checkpoint), deliveryId + ".json");
    privateDirectory(storage.approvalRoot);
    for (const dir of [storage.approvalRoot, storage.checkpointDir]) assert.equal(statSync(dir).mode & 0o777, 0o700);
    for (const file of [files.checkpoint, files.result]) {
      writePrivateJson(file, { first: true }, "replace");
      writePrivateJson(file, { scope: storage.scope, workflow: { claim: { attemptId } } }, "replace");
      assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.ok(!readFileSync(file, "utf8").includes(attemptId));
    }
    const receipt = approvalPath(storage, action);
    assert.equal(path.basename(receipt), action + ".json");
    writePrivateJson(receipt, approval(storage.scope), "create");
    assert.equal(statSync(receipt).mode & 0o777, 0o600);
    assert.throws(() => writePrivateJson(receipt, {}, "create"), /already exists/);
  }
  for (const storage of scopes) {
    const files = jobStorage(storage, job);
    for (const file of [files.checkpoint, files.result]) assert.equal(readPrivateJson(file).scope, storage.scope);
    const receipt = approvalPath(storage, action);
    assert.equal(readApproval(receipt, storage).scope, storage.scope);
    if (storage !== a) assert.throws(() => readApproval(receipt, a), /path/);
  }
  const other = approvalPath(scopes[1], action);
  copyFileSync(approvalPath(a, action), other);
  assert.throws(() => readApproval(other, scopes[1]), /receipt/);
});

test("disposable compatibility rehearsal holds each legacy artifact without reading, adopting or deleting it", t => {
  for (const kind of ["checkpoint", "result", "receipt", "worktree", "home-action", "custom-action"]) {
    const env = fixture(t), storage = workerStorage(env);
    const old = path.join(storage.checkpointBase, deliveryId + ".json");
    const file = kind === "checkpoint" ? old : kind === "result" ? old + ".result.json"
      : kind === "receipt" ? path.join(storage.deliveryBase, "receipts", deliveryId + ".json")
      : kind === "worktree" ? path.join(storage.deliveryBase, "worktrees", deliveryId)
      : path.join(kind === "home-action" ? storage.homeBase : storage.checkpointBase, "actions", action + ".json");
    privateDirectory(path.dirname(file));
    if (kind === "worktree") mkdirSync(file);
    const marker = kind === "worktree" ? path.join(file, "preserve") : file;
    writeFileSync(marker, "untrusted legacy bytes", { mode: 0o600 });
    const check = () => kind.endsWith("action") ? approvalPath(storage, action) : jobStorage(storage, job);
    assert.throws(check, /unscoped.*worker-storage.md/);
    assert.equal(readFileSync(marker, "utf8"), "untrusted legacy bytes");
    assert.equal(existsSync(storage.checkpointDir) || existsSync(storage.deliveryRoot), false);
    assert.doesNotThrow(() => jobStorage(storage, "unrelated"));
    assert.doesNotThrow(() => approvalPath(storage, "unrelated"));
  }
});

test("unsafe roots, directory aliases, linked files and permissive modes fail closed", t => {
  const env = fixture(t), storage = workerStorage(env);
  for (const value of ["relative", "", "/a/../b", "/a\0b"]) {
    for (const key of ["BUILD_CHECKPOINT_DIR", "BUILD_DELIVERY_ROOT"]) assert.throws(() => workerStorage({ ...env, [key]: value }));
  }
  for (const id of ["../escape", "/abs", "a/b", ".", "", "x.json"]) assert.throws(() => approvalPath(storage, id));
  const outside = path.join(env.HOME, "outside");
  privateDirectory(outside);
  symlinkSync(outside, storage.checkpointBase);
  assert.throws(() => jobStorage(storage, job), /Unsafe/);
  assert.throws(() => privateDirectory(storage.approvalRoot), /Unsafe/);
  assert.deepEqual(readdirSync(outside), []);
  rmSync(storage.checkpointBase);
  assert.throws(() => jobStorage(storage, job, true), /Missing preserved/);
  privateDirectory(storage.deliveryRoot);
  symlinkSync(outside, path.join(storage.deliveryRoot, "receipts"));
  assert.throws(() => jobStorage(storage, job), /Unsafe/);
  rmSync(path.join(storage.deliveryRoot, "receipts"));
  const files = jobStorage(storage, job);
  privateDirectory(storage.approvalRoot);
  const target = path.join(outside, "keep");
  writeFileSync(target, "untouched", { mode: 0o600 });
  for (const file of [files.checkpoint, files.result, approvalPath(storage, action)]) {
    for (const link of [symlinkSync, linkSync]) {
      link(target, file);
      assert.throws(() => readPrivateJson(file), /Unsafe/);
      assert.throws(() => writePrivateJson(file, {}, "replace"), /Unsafe/);
      assert.equal(readFileSync(target, "utf8"), "untouched");
      rmSync(file);
    }
    writeFileSync(file, "{}");
    chmodSync(file, 0o644);
    assert.throws(() => readPrivateJson(file), /Unsafe/);
    assert.throws(() => writePrivateJson(file, {}, "replace"), /Unsafe/);
    rmSync(file);
  }
  chmodSync(storage.checkpointDir, 0o755);
  assert.throws(() => jobStorage(storage, job), /unsafe/);
  assert.equal(statSync(storage.checkpointDir).mode & 0o777, 0o755);
  symlinkSync(path.join(outside, "missing"), path.join(storage.checkpointBase, deliveryId + ".json"));
  assert.throws(() => jobStorage(storage, job), /unscoped/);
});

test("equal Git jobs retain separate detached deliveries and cannot verify copied T3 ownership", async t => {
  const env = fixture(t), checkout = path.join(env.HOME, "source");
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=F", "-c", "user.email=f@localhost", ...args],
    { cwd: checkout, encoding: "utf8", env: { NODE_ENV: "test", PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "" } }).trim();
  mkdirSync(checkout);
  git("init", "-q");
  writeFileSync(path.join(checkout, "a"), "base\n");
  git("add", "a");
  git("commit", "-qm", "base");
  const spec = { baseRevision: git("rev-parse", "HEAD"), scope: ["a"] };
  const [a, b] = [pilot, { ...pilot, projectId: "other" }].map(binding => ({
    checkout, spec, jobId: job, root: jobStorage(workerStorage(env, binding), job).deliveryRoot,
  }));
  const first = await prepareDelivery(a);
  writeFileSync(path.join(first.cwd, "a"), "first\n");
  const second = await prepareDelivery(b);
  assert.equal(first.deliveryId, deliveryId);
  assert.equal(second.deliveryId, deliveryId);
  assert.notEqual(first.cwd, second.cwd);
  assert.equal(readFileSync(path.join(second.cwd, "a"), "utf8"), "base\n");
  assert.deepEqual(await prepareDelivery({ ...a, checkpoint: first }), first);
  await assert.rejects(prepareDelivery({ ...b, checkpoint: first }), /mismatch/);
  const cwd = path.join(env.HOME, "adopted"), branch = "build/test";
  git("worktree", "add", "-qb", branch, cwd, spec.baseRevision);
  const adopted = { jobId: "adopt", worktree: { cwd, branch } };
  const cp = await adoptDelivery({ ...a, ...adopted });
  const receipt = (root: string) => path.join(root, "receipts", cp.deliveryId + ".json");
  assert.equal((await verifyDelivery({ ...b, ...adopted, cwd })).ok, false);
  copyFileSync(receipt(a.root), receipt(b.root));
  assert.equal((await verifyDelivery({ ...b, ...adopted, cwd })).ok, false);
  await assert.rejects(adoptDelivery({ ...b, ...adopted }), /mismatch/);
  assert.equal((await verifyDelivery({ ...a, ...adopted, cwd })).ok, true);
});

test("the worker writes only its scoped checkpoint and result, and holds legacy jobs before any execution", async t => {
  const { default: ts } = await import("typescript");
  const { runInNewContext } = await import("node:vm");
  const entry = ts.transpileModule(readFileSync("scripts/build-worker.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const env = fixture(t), storage = workerStorage(env);
  const files = jobStorage(storage, job);
  const privateId = randomUUID(), root = "/untrusted", head = "b".repeat(40);
  const events: string[] = [];
  let research = false;
  const prompts: {sandbox:string;prompt:string}[] = [];
  const deps: Record<string, unknown> = {
    "node:path": path, "node:crypto": { createHash }, "node:fs": { existsSync: () => false, readFileSync: () => { throw Error(); } },
    "node:child_process": { execFileSync: () => head },
    "../lib/build/watch-receipts": watchReceipts,
    "../lib/build/watch-finding": await import("./watch-finding"),
    "../lib/build/contract": await import("./contract"),
    "../lib/build/worker-storage": { jobStorage, privateDirectory, workerStorage, writePrivateJson },
    "../lib/build/worker-diagnostics": { workerMode: () => ({ mode: "once" }),
      workerInventory: () => () => () => ({ scan: { head, files: [] }, changed: 0 }) },
    "../lib/build/playbook": { guidanceFiles: [], skillsDir: "skills", playbookDefaults: { task: { text: "" }, review:{text:"Propose code changes"} } },
    "../lib/build/delivery": {
      prepareDelivery: (input: { root: string }) => { events.push(input.root); return { cwd: "fake" }; },
      verifyDelivery: (input: { root: string }) => { events.push(input.root); return { ok: true, files: [] }; },
    },
    "../lib/build/cli": { runCliAttempt: ({sandbox,prompt}:{sandbox:string;prompt:string}) => {
      prompts.push({sandbox,prompt});
      events.push("fake turn");
      return { status: "completed", stopped: true, text: "done" };
    } },
  };
  const cycle = (prior = {}) => runInNewContext(entry, {
    exports: {}, URL, Buffer, AbortSignal, AbortController, setInterval: () => 1, clearInterval: () => {},
    require: (name: string) => deps[name] ?? {}, console: { log() {}, error() {} },
    process: { argv: ["node", "/worker", "--once"], exit: () => events.push("held"), cwd: () => env.HOME,
      env: { ...env, BUILD_EXECUTOR: "cli", BUILD_CLI_REVIEW:"1", BUILD_CLI_IMPLEMENTATION: "1", BUILD_WORKER_SECRET: "x".repeat(64) } },
    fetch: async (_: URL, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.action === "poll") {
        assert.equal(body.watchProtocol, watchReceipts.watchProtocol);
        return Response.json({ paused: false, watch: [], ...(research && {research:"readonly-v1"}) });
      }
      if (body.action === "claim" && research) {
        assert.equal(body.research,"readonly-v1");
        return Response.json({job:{id:job,approval:{research:"b".repeat(64)},attempt:{},
          spec:{taskType:"review",tools:["git-read"],baseRevision:head,scope:["page.ts"],outcome:"Find supporting evidence",
            acceptance:["Source observation"]},checkpoint:prior},playbook:{memory:"Unrelated project memory"}});
      }
      if (body.action === "claim") return Response.json({ job: { id: job, root, projectId: "other", repository: "foreign",
        checkpoint: { ...prior, workflow: { claim: { attemptId: privateId } } }, spec: { taskType: "implementation", baseRevision: head }, attempt: {} } });
      if (body.action === "complete") events.push(body.checkpoint.localCheckpoint);
      return Response.json({});
    },
  });
  await cycle();
  assert.deepEqual(events, [storage.deliveryRoot, storage.deliveryRoot, "fake turn", storage.deliveryRoot, files.checkpoint]);
  assert.equal(readPrivateJson(files.checkpoint).jobId, job);
  assert.equal(readPrivateJson(files.result).text, "done");
  assert.ok(!readFileSync(files.checkpoint, "utf8").includes(privateId));
  research=true;
  await cycle({feedback:[{decision:"redo",note:"Change this page"}]});
  assert.equal(prompts.length,2);
  assert.equal(prompts[1].sandbox,"read-only");
  assert.match(prompts[1].prompt,/Find supporting evidence/);
  assert.doesNotMatch(prompts[1].prompt,/Propose code changes|Unrelated project memory|Change this page|proposals/);
  assert.equal(readPrivateJson(files.checkpoint).proposals,undefined);
  research=false;
  events.length = 0;
  await cycle({ t3: { worktreePath: "/preserved" } });
  assert.deepEqual(events, ["held"]);
  events.length = 0;
  const old = path.join(storage.checkpointBase, deliveryId + ".json");
  writeFileSync(old, "preserve");
  await cycle();
  assert.deepEqual(events, ["held"]);
  assert.equal(readFileSync(old, "utf8"), "preserve");
});

test("operator preview uses the same scoped delivery as the worker and stops on a legacy receipt", async t => {
  const { default: ts } = await import("typescript");
  const { runInNewContext } = await import("node:vm");
  const entry = ts.transpileModule(readFileSync("scripts/build-recheck.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const env = fixture(t), storage = workerStorage(env);
  const receipts = path.join(storage.deliveryRoot, "receipts");
  privateDirectory(receipts);
  writePrivateJson(path.join(receipts, deliveryId + ".json"), {}, "create");
  const preview = async () => {
    const events: string[] = [];
    const deps: Record<string, unknown> = {
      "node:path": path,
      "../lib/build/worker-storage": { workerStorage, jobStorage },
      "../lib/build/project-access": { projectForDatabaseOperator: () => pilot, projectIdOf: () => pilot.projectId },
      "../lib/db": { $disconnect() {}, buildJob: { findUniqueOrThrow: () => ({ state: "failed", checkpoint: {
        result: { status: "completed", stopped: true }, t3: { threadId: "fake", worktreePath: "/synthetic", branch: "build/test" },
        delivery: { root: "/untrusted" }, localCheckpoint: "/untrusted",
      } }) } },
      "../lib/build/store": { requireCondition: assert.ok },
      "../lib/build/t3": { showThread: () => { events.push("show"); return { thread: { status: "completed" } }; } },
      "../lib/build/contract": { jobSpec: { parse: () => ({}) } },
      "../lib/build/delivery": { verifyDelivery: ({ root }: { root: string }) => { events.push(root); return { ok: true, errors: [] }; } },
      "../lib/build/review": { describeChanges() {} },
    };
    await runInNewContext(entry, { exports: {}, require: (name: string) => deps[name],
      process: { argv: ["node", "/recheck", job], env, cwd: () => env.HOME },
      console: { log: (msg: string) => events.push(JSON.parse(msg).apply ? "apply" : "preview"), error: (msg: string) => events.push(msg) } });
    return events;
  };
  assert.deepEqual(await preview(), ["show", storage.deliveryRoot, "preview"]);
  const old = path.join(storage.deliveryBase, "receipts");
  privateDirectory(old);
  writeFileSync(path.join(old, deliveryId + ".json"), "preserve");
  const events = await preview();
  assert.equal(events.length, 1);
  assert.match(events[0], /unscoped/);
});
