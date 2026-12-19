const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { Worker, Queue } = require("bullmq");
const { reconcile, legacyIdle } = require("./start-crm-worker.cjs");

// Supply a local executable. Never use an existing Redis server or application credentials.
test("BullMQ finishes the old claim, holds the next, then hands off once", {
  skip: !process.env.ESTIO_TEST_REDIS_SERVER, timeout: 15000,
}, async t => {
  const dir = fs.mkdtempSync("/tmp/estio-bull-");
  const socket = path.join(dir, "test.sock");
  const redis = spawn(process.env.ESTIO_TEST_REDIS_SERVER, [
    "--port", "0", "--unixsocket", socket, "--unixsocketperm", "700",
    "--save", "", "--appendonly", "no", "--dir", dir,
  ], { cwd: dir, env: {}, stdio: "ignore" });
  const exit = new Promise(resolve => redis.once("exit", resolve));
  const connections = [];
  let finish;
  const held = new Promise(resolve => { finish = resolve; });
  t.after(async () => {
    finish();
    await Promise.all(connections.map(c => c.close(true)));
    redis.kill("SIGTERM");
    await exit;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function until(fn) {
    for (let i = 0; i < 200; i++) {
      if (await fn()) return;
      await delay(20);
    }
    assert.fail("State change timed out");
  }
  await until(() => fs.existsSync(socket));
  const connection = { path: socket, maxRetriesPerRequest: null };
  const queue = new Queue("handoff", { connection });
  connections.push(queue);
  const claims = [];
  const [old, next] = ["old", "next"].map(slot => {
    const worker = new Worker("handoff", async job => {
      claims.push(slot + "-" + job.name);
      if (job.name === "first") await held;
    }, { connection, autorun: false, concurrency: 1 });
    connections.push(worker);
    return worker;
  });
  await Promise.all([old.waitUntilReady(), next.waitUntilReady()]);
  await reconcile([old, next], false);
  await queue.add("first", {});
  await queue.add("second", {});
  assert.equal(await queue.getWaitingCount(), 2);
  assert.equal(await reconcile([old], true), "active");
  await until(() => claims.length === 1);
  assert.equal(await legacyIdle([next]), false);
  let acknowledged = false;
  const pausing = reconcile([old], false).then(() => { acknowledged = true; });
  await delay(40);
  assert.equal(acknowledged, false);
  finish();
  await pausing;
  assert.equal(await legacyIdle([next]), true);
  assert.equal(await queue.getWaitingCount(), 1);
  assert.equal(await reconcile([next], true), "active");
  await until(async () => (await queue.getCompletedCount()) === 2);
  await reconcile([next], false);
  await reconcile([old], true);
  await queue.add("rollback", {});
  await until(async () => (await queue.getCompletedCount()) === 3);
  assert.deepEqual(claims, ["old-first", "next-second", "old-rollback"]);
});
