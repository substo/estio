import assert from "node:assert/strict";
import test from "node:test";
import type { StudioDb } from "../../db";
import { runRetentionSweep } from "./retention-sweep";

function db(steps: Array<Record<string, number> | Error>) {
  const calls: Array<Record<string, unknown>> = [];
  const fake = { async call(fn: string, args: Record<string, unknown>) {
    assert.equal(fn, "studio_trends_purge_expired");
    calls.push(args);
    const step = steps[calls.length - 1] ?? {};
    if (step instanceof Error) throw step;
    return step;
  } } as unknown as StudioDb;
  return { fake, calls };
}

test("one step when nothing reaches the batch size", async () => {
  const { fake, calls } = db([{ observationsDeleted: 3, runsDeleted: 1 }]);
  const result = await runRetentionSweep(fake, { now: new Date("2026-12-18T00:00:00Z"), batchSize: 100 });
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].p_now, calls[0].p_limit], ["2026-12-18T00:00:00.000Z", 100]);
  assert.deepEqual([result.observationsDeleted, result.runsDeleted, result.batches, result.more], [3, 1, 1, false]);
});

test("repeats while a step finds a full batch, and adds the counts", async () => {
  const { fake, calls } = db([{ metadataDeleted: 10 }, { observationsDeleted: 10, notificationsDeleted: 2 }, { observationsDeleted: 4 }]);
  const result = await runRetentionSweep(fake, { batchSize: 10, maxBatches: 5 });
  assert.equal(calls.length, 3);
  assert.deepEqual([result.observationsDeleted, result.metadataDeleted, result.notificationsDeleted, result.batches, result.more], [14, 10, 2, 3, false]);
});

test("stops at the batch limit and says more work is left", async () => {
  const { fake, calls } = db([{ planMissed: 5 }, { planMissed: 5 }, { planMissed: 5 }]);
  const result = await runRetentionSweep(fake, { batchSize: 5, maxBatches: 2 });
  assert.equal(calls.length, 2);
  assert.deepEqual([result.planMissed, result.more], [10, true]);
});

test("a passed deadline starts no step", async () => {
  const { fake, calls } = db([{}]);
  const result = await runRetentionSweep(fake, { deadline: Date.now() - 1 });
  assert.equal(calls.length, 0);
  assert.equal(result.more, true);
});

test("the batch size is bounded to what SQL accepts", async () => {
  const big = db([{}]);
  await runRetentionSweep(big.fake, { batchSize: 999_999 });
  assert.equal(big.calls[0].p_limit, 5000);
  const small = db([{}]);
  await runRetentionSweep(small.fake, { batchSize: 0 });
  assert.equal(small.calls[0].p_limit, 1);
});

test("a database error is thrown to the caller; the dispatcher counts it as unconfirmed", async () => {
  await assert.rejects(() => runRetentionSweep(db([new Error("down")]).fake), /down/);
});

test("junk counts are ignored", async () => {
  const { fake } = db([{ observationsDeleted: -4, runsDeleted: Number.NaN }]);
  const result = await runRetentionSweep(fake);
  assert.deepEqual([result.observationsDeleted, result.runsDeleted], [0, 0]);
});
