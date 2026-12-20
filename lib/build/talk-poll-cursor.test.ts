import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { talkPollCursor } from "./talk-poll-cursor";

test("a poll cursor authenticates the project and worker without disclosing group or key sizes", async () => {
  const local = talkPollCursor("pilot", "worker");
  const position = { id: "private-" + "\n".repeat(122), at: -8640000000000000, through: 8640000000000000 };
  const full = { active: position, background: position };
  const cursor = await local.write(full);
  assert.deepEqual(await local.read(cursor), full);
  assert.notEqual(await local.write(full), cursor);
  assert.equal((await local.write({})).length, cursor.length);
  assert.deepEqual(await talkPollCursor("other", "worker").read(cursor), {});
  assert.deepEqual(await talkPollCursor("pilot", "other").read(cursor), {});
  assert.deepEqual(await local.read(cursor.slice(1)), {});
});

// Exercise only the poll protocol. All other loops suspend on fake inputs.
// No checkout, worker service, real transport, native tool or model is available.
test("the poll loop echoes only its own cursor, resets on rollback and never logs server details", async () => {
  const entry = ts.transpileModule(readFileSync("scripts/build-worker.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const wait = () => new Promise<never>(() => {});
  const logs: unknown[] = [], polls: object[] = [];
  const deps: Record<string, unknown> = {
    "node:path": path, "node:child_process": { execFileSync: () => "a".repeat(40) },
    "../lib/build/worker-storage": { workerStorage: () => ({}) },
    "../lib/build/worker-diagnostics": { workerMode: () => ({ mode: "loop" }), workerInventory: () => () => wait },
    "../lib/studio/companion/native-usage": { readNativeUsage: wait },
  };
  const finished = Promise.withResolvers<void>();
  const log = (...args: unknown[]) => logs.push(args);
  vm.runInNewContext(entry, {
    exports: {}, URL, Buffer, AbortSignal, console: { log, error: log },
    process: { argv: ["node", "/worker"], cwd: () => "/fixture",
      env: { HOME: "/fixture", BUILD_WORKER_ID: "worker", BUILD_WORKER_SECRET: "x".repeat(64) } },
    require: (name: string) => deps[name] ?? {},
    setTimeout: (again: () => void, delay: number) => {
      if (delay !== 3000) finished.reject(new Error("Unexpected timer"));
      else if (polls.length === 4) finished.resolve();
      else again();
    },
    fetch: async (_: URL, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (["poll", "release-candidate"].includes(body.action)) return wait();
      polls.push(body);
      if (polls.length === 1) return Response.json({ talks: [], cursor: "opaque", detail: "private" });
      if (polls.length === 2) return Response.json({ error: "private rejection" }, { status: 400 });
      return Response.json({ talks: [] });
    },
  });
  await finished.promise;
  const initial = { action: "talk-poll", workerId: "worker" };
  assert.deepEqual(polls, [initial, { ...initial, cursor: "opaque" }, initial, initial]);
  assert.deepEqual(logs, [["Build talk poll failed"]]);
});
