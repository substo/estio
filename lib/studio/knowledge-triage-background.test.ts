import assert from "node:assert/strict";
import { test } from "node:test";
import { backfillEta } from "./knowledge-conversations-policy";

test("the backfill estimate comes from the rate so far and stays quiet until it can be honest", () => {
  const now = Date.parse("2026-12-02T10:30:00.000Z");
  const started = "2026-12-02T10:00:00.000Z";
  assert.equal(backfillEta({ read: 0, total: 400, startedAt: started }, now), null);
  assert.equal(backfillEta({ read: 40, total: 400 }, now), null);
  assert.equal(backfillEta({ read: 400, total: 400, startedAt: started, complete: true }, now), null);
  assert.equal(backfillEta({ read: 100, total: 400, startedAt: started }, now), "about 90 min left".replace("90 min", "1.5 h"));
  assert.equal(backfillEta({ read: 200, total: 400, startedAt: started, estimated: true }, now), "roughly 30 min left");
});
