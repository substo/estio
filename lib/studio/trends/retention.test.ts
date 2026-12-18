import assert from "node:assert/strict";
import test from "node:test";
import { addDays, derivedDeleteBy, isPastDeleteBy, observationDeleteBy } from "./retention";

test("addDays adds whole days in UTC", () => {
  assert.equal(addDays("2026-12-18T12:00:00.000Z", 30), "2027-01-17T12:00:00.000Z");
  assert.equal(addDays("2026-12-18T12:00:00.000Z", 0), "2026-12-18T12:00:00.000Z");
  assert.throws(() => addDays("nope", 1), RangeError);
  assert.throws(() => addDays("2026-12-18T00:00:00Z", -1), RangeError);
});

test("deleteBy counts from the observation time, so a refresh never renews an old snapshot", () => {
  const grantToday = { retentionMaxDays: 30 };
  const old = observationDeleteBy(grantToday, "2026-11-01T00:00:00.000Z");
  const fresh = observationDeleteBy(grantToday, "2026-12-18T00:00:00.000Z");
  assert.equal(old, "2026-12-01T00:00:00.000Z");
  assert.equal(fresh, "2027-01-17T00:00:00.000Z");
  assert.ok(isPastDeleteBy(old, new Date("2026-12-18T00:00:00.000Z")));
  assert.ok(!isPastDeleteBy(fresh, new Date("2026-12-18T00:00:00.000Z")));
});

test("a grant that allows no storage gives no deleteBy", () => {
  assert.equal(observationDeleteBy({ retentionMaxDays: null }, "2026-12-18T00:00:00.000Z"), null);
});

test("derived data lives no longer than its earliest input", () => {
  assert.equal(derivedDeleteBy(["2027-02-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z", "2027-03-01T00:00:00.000Z"]), "2027-01-01T00:00:00.000Z");
  assert.equal(derivedDeleteBy(["2027-02-01T00:00:00.000Z"]), "2027-02-01T00:00:00.000Z");
});

test("derived data from a non-storable or missing input cannot be stored", () => {
  assert.equal(derivedDeleteBy([]), null);
  assert.equal(derivedDeleteBy(["2027-02-01T00:00:00.000Z", null]), null);
  assert.equal(derivedDeleteBy(["not a date"]), null);
});

test("isPastDeleteBy is inclusive and fails closed", () => {
  const now = new Date("2026-12-18T00:00:00.000Z");
  assert.ok(isPastDeleteBy("2026-12-18T00:00:00.000Z", now));
  assert.ok(!isPastDeleteBy("2026-12-18T00:00:00.001Z", now));
  assert.ok(isPastDeleteBy(null, now));
  assert.ok(isPastDeleteBy("garbage", now));
});
