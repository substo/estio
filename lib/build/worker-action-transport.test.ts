import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { workerStorage } from "./worker-storage";
import { actionPrompt, type runThreadAction } from "./thread-action";

const entry = ts.transpileModule(readFileSync("scripts/build-worker.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const protocol = "action-attempt-v1", sha = "a".repeat(40);
const identity = { workerId: "one", id: "job", actionId: randomUUID(), attemptId: randomUUID() };
const attempt = { protocol, ...identity };
const ack = { dispatched: true, attempt };
const workflow = { id: identity.actionId, kind: "merge", state: "queued", at: "now" };
const claim = { attempt, job: { id: identity.id, spec: { title: "Test", baseRevision: sha },
  checkpoint: { workflow, evidence: { files: ["page.ts"], diffDigest: "digest" },
    t3: { threadId: "linked", worktreePath: "/task", branch: "build/test" }, merge: { sha } } } };

// Run exactly one real mergeLoop iteration. Other loops suspend on their first fake read.
async function relay(options: { claim?: unknown; ack?: unknown; disabled?: boolean; fail?: "dispatch" | "turn" | "completion";
  active?: boolean; workflow?: object } = {}) {
  const events: string[] = [], reports: Record<string, unknown>[] = [], logs: string[] = [], prompts: string[] = [];
  const forbidden: string[] = [];
  const deny = (name: string) => { forbidden.push(name); throw new Error(name); };
  const wait = () => new Promise<never>(() => {});
  const log = (...args: unknown[]) => logs.push(JSON.stringify(args));
  const storage = workerStorage({ HOME: "/fixture", BUILD_CHECKPOINT_DIR: "/custom" });
  const dependencies: Record<string, unknown> = {
    "node:path": path, "node:fs": { mkdirSync() {}, readFileSync() { throw new Error("No catalog"); } },
    "node:child_process": { execFileSync: (cmd: string, args: string[]) =>
      cmd === "git" && ["ls-remote", "merge-base"].includes(args[0]) ? sha : deny(cmd) },
    "../lib/build/worker-diagnostics": { workerMode: () => ({ mode: "loop" }), workerInventory: () => () => wait },
    "../lib/studio/companion/native-usage": { readNativeUsage: wait },
    "../lib/build/worker-storage": { workerStorage, jobStorage: () => storage },
    "../lib/build/delivery": { verifyDelivery: ({ root }: { root: string }) =>
      root === storage.deliveryRoot ? { ok: true, diffDigest: "digest" } : deny("delivery root") },
    "../lib/build/t3": { showThread: () => Promise.resolve({ thread: { status: options.active ? "running" : "idle" } }) },
    "../lib/build/thread-action": { runThreadAction: async (input: Parameters<typeof runThreadAction>[0]) => {
      if (input.approvalRoot !== storage.approvalRoot) deny("approval root");
      events.push("verify");
      prompts.push(JSON.stringify(input));
      if (!input.action.reconcile) {
        await input.dispatched();
        events.push("send");
        prompts.push(actionPrompt(input.action, { ...input, receipt: path.join(input.approvalRoot, input.action.id + ".json"), checkpointBase: storage.checkpointBase }));
      }
      if (options.fail === "turn") throw new Error("Turn interrupted");
      return { sha, text: "verified" };
    } },
  };
  const finished = Promise.withResolvers<void>();
  vm.runInNewContext(entry, {
    exports: {}, URL, Buffer, AbortSignal, console: { log, error: log },
    process: { argv: ["node", "/worker"], cwd: () => "/fixture", exit: () => deny("exit"),
      env: { HOME: "/fixture", BUILD_CHECKPOINT_DIR: "/custom", BUILD_WORKER_ID: identity.workerId, BUILD_WORKER_SECRET: "x".repeat(40), BUILD_CLI_IMPLEMENTATION: options.disabled ? "0" : "1" } },
    require: (name: string) => dependencies[name] ?? new Proxy({}, { get: (_, method) => () => deny(name + "." + String(method)) }),
    setTimeout: (_: unknown, ms: number) => ms === 10000 ? finished.resolve() : deny("timer"),
    fetch: async (_: URL, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (["talk-poll", "poll"].includes(body.action)) return wait();
      if (body.action === "release-candidate") return Response.json({});
      events.push(body.action);
      reports.push(body);
      if (body.action === "thread-action-claim") {
        const response = structuredClone(claim);
        Object.assign(response.job.checkpoint.workflow, options.workflow);
        return Response.json(options.claim ?? response);
      }
      if (body.action === "thread-action-dispatched") {
        if (options.fail === "dispatch") throw new Error(identity.attemptId);
        return Response.json(options.ack ?? ack);
      }
      if (body.action === "thread-action-complete") {
        if (options.fail === "completion") throw new Error(identity.attemptId);
        return Response.json({});
      }
      return deny(body.action);
    },
  });
  await finished.promise;
  assert.deepEqual(forbidden, []);
  assert.deepEqual(reports[0], { action: "thread-action-claim", workerId: identity.workerId, protocol });
  assert.ok(!JSON.stringify([logs, prompts]).includes(identity.attemptId));
  for (const body of reports.slice(1)) {
    for (const [k, v] of Object.entries(identity)) assert.equal(body[k], v);
    assert.ok(!String(body.text).includes(identity.attemptId));
  }
  return { events, reports, logs };
}

test("the worker waits for the matching durable acknowledgement and reports the same attempt", async () => {
  for (const patch of [{}, { resume: true, dispatched: true }, { kind: "deploy", revision: sha }]) {
    const { events, reports } = await relay({ workflow: patch });
    assert.deepEqual(events, ["thread-action-claim", "verify", "thread-action-dispatched", "send", "thread-action-complete"]);
    assert.deepEqual(reports[1], { action: "thread-action-dispatched", ...identity });
    assert.deepEqual(reports[2], { action: "thread-action-complete", ...identity, ok: true, stopped: true, sha, text: "verified" });
  }
  const check = await relay({ workflow: { reconcile: true } });
  assert.deepEqual(check.events, ["thread-action-claim", "verify", "thread-action-complete"]);
  assert.equal(check.reports[1].ok, true);
});

test("old servers and missing, malformed or mismatched claim evidence never reach the thread", async () => {
  for (const bad of [undefined, {}, { ...attempt, protocol: "other" }, { ...attempt, workerId: "two" }, { ...attempt, id: "other" },
    { ...attempt, actionId: randomUUID() }, { ...attempt, attemptId: identity.actionId }, { ...attempt, attemptId: [identity.attemptId] },
    { ...attempt, attemptId: "invalid" }, { ...attempt, attemptId: undefined }]) {
    const result = await relay({ claim: { ...claim, attempt: bad } });
    assert.deepEqual(result.events, ["thread-action-claim"]);
  }
  for (const patch of [{ claim: attempt }, { attemptId: attempt.attemptId }, { reconcile: "false" }, { dispatched: true }]) {
    assert.deepEqual((await relay({ workflow: patch })).events, ["thread-action-claim"]);
  }
});

test("a missing or stale dispatch acknowledgement cannot authorize a send", async () => {
  for (const bad of [{}, { id: identity.id }, { ...ack, dispatched: false }, { dispatched: true },
    ...[{ protocol: "old" }, { workerId: "other" }, { id: "other" }, { actionId: randomUUID() }, { attemptId: randomUUID() }]
      .map(patch => ({ ...ack, attempt: { ...attempt, ...patch } }))]) {
    const result = await relay({ ack: bad });
    assert.deepEqual(result.events, ["thread-action-claim", "verify", "thread-action-dispatched", "thread-action-complete"]);
    assert.equal(result.reports[2].ok, false);
  }
  const lost = await relay({ fail: "dispatch" });
  assert.ok(!lost.events.includes("send"));
  assert.equal(lost.reports[2].ok, false);
});

test("opt-in, unconfirmed stop and lost completion retain their separate outcomes", async () => {
  const disabled = await relay({ disabled: true });
  assert.deepEqual(disabled.events, ["thread-action-claim", "thread-action-complete"]);
  assert.equal(disabled.reports[1].ok, false);
  const failed = await relay({ fail: "turn", active: true });
  assert.equal(failed.reports[2].ok, false);
  assert.equal(failed.reports[2].stopped, false);
  const lost = await relay({ fail: "completion" });
  assert.equal(lost.logs.length, 1);
  assert.equal(lost.reports.length, 3);
  assert.equal(lost.reports[2].ok, true);
});
