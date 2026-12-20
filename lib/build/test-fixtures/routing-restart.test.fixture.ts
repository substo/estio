import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import type { routingConsumer } from "./routing-consumer.test.fixture";

type Consumer = Awaited<ReturnType<typeof routingConsumer>>;
type Proof = Consumer["accepted"][number];
type Stop = "reserved" | "dispatched" | "accepted";

// The disposable cluster's private directory outlives every child. Keep the
// destination separate from PostgreSQL, including its own run and receipt IDs.
export function fakeDestination(root: string) {
  function append(name: string, value: unknown) {
    writeFileSync(root + "/" + name, JSON.stringify(value), { flag: "wx", mode: 0o400, flush: true });
  }
  function read(name: string) {
    return JSON.parse(readFileSync(root + "/" + name, "utf8"));
  }
  function history() {
    const sent = existsSync(root + "/dispatch") ? read("dispatch").binding : null;
    const run: Proof | null = existsSync(root + "/accepted") ? read("accepted") : null;
    const receipts = existsSync(root + "/receipt") ? [read("receipt")] : [];
    return { complete: true, receipts, dispatches: sent ? [sent] : [], acceptances: run ? [run] : [] };
  }
  const snapshot = () => readdirSync(root).sort().map(name => [name, readFileSync(root + "/" + name, "utf8")]);
  return { append, read, history, snapshot };
}

export function restartFixture(dir: string, eventId: string) {
  const root = dir + "/" + eventId;
  mkdirSync(root, { mode: 0o700 });
  const destination = fakeDestination(root);
  function start(mode: Stop | "inspect") {
    const child = fork("lib/build/test-fixtures/routing-process.test.fixture.ts", [dir, eventId, mode], {
      execArgv: ["--v8-pool-size=2", "--import", "tsx"],
      env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: dir, TMPDIR: dir, TSX_DISABLE_CACHE: "1" },
      timeout: 20000,
    });
    const exit = new Promise<string>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve(signal ?? String(code)));
    });
    return { child, exit };
  }

  async function race(stop: Stop, grant: Consumer["required"]) {
    destination.append("grant", grant);
    const contenders = [start(stop), start(stop)];
    try {
      // Inspection takes the writer lock. Finish both inspections before
      // the nonblocking association reads. Neither contender can dispatch
      // while the losing writer is still in its transaction.
      for (const stage of ["inspected", "prepared", "reserved"]) {
        await Promise.all(contenders.map(async ({ child, exit }) => {
          const message = new Promise(resolve => child.once("message", resolve));
          assert.equal(await Promise.race([message, exit]), stage);
        }));
        for (const { child } of contenders) child.send("continue");
      }
      assert.deepEqual((await Promise.all(contenders.map(c => c.exit))).sort(), ["0", "SIGKILL"]);
    } finally {
      for (const { child } of contenders) if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    }
  }

  async function inspect() {
    const reader = start("inspect");
    assert.equal(await reader.exit, "0");
  }
  return { ...destination, race, inspect };
}
