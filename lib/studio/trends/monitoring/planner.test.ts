import assert from "node:assert/strict";
import test from "node:test";
import {
  CHECKPOINT_HOURS, ageSeconds, checkTiming, checkpointForAge, checkpointWindow, checkpointsToPlan, dueChecks, isBackfill, missedChecks,
  prioritizeChecks, selectDueIds, timingFor, type PlanCheck,
} from "./planner";

const T0 = Date.parse("2026-12-18T12:00:00.000Z");
const min = (n: number) => n * 60_000;
const at = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

test("checkpoints are 1, 3, 6, 12, 24, 48, 72 and 168 hours", () => {
  assert.deepEqual([...CHECKPOINT_HOURS], [1, 3, 6, 12, 24, 48, 72, 168]);
});

test("age is the whole seconds between publication and observation; unknown or negative is null", () => {
  assert.equal(ageSeconds(at(-min(65)), at(0)), 3900);
  assert.equal(ageSeconds(at(-1999), at(0)), 1);
  assert.equal(ageSeconds(null, at(0)), null);
  assert.equal(ageSeconds("not a date", at(0)), null);
  assert.equal(ageSeconds(at(0), at(-1)), null);
  assert.equal(ageSeconds(at(0), at(0)), 0);
});

// The same ages the SQL assertions use (studio/tests/trends-monitor-assertions.sql, sections 7 and 12), plus the window ends.
test("checkpoint windows are [0.85 h, 1.15 h] with both ends included, as in SQL", () => {
  const table: Array<[number, number | null]> = [
    [0, null], [1800, null],              // 30 minute old post: no checkpoint
    [3059, null], [3060, 1],              // 0.85 h of 1 h = 3060 s
    [3900, 1],                            // the 65 minute observation of section 12
    [4140, 1], [4141, null],              // 1.15 h = 4140 s
    [9179, null], [9180, 3], [12420, 3], [12421, null],
    [18359, null], [18360, 6], [21600, 6], [24840, 6], [24841, null],
    [36720, 12], [49680, 12],
    [73440, 24], [99360, 24],
    [146880, 48], [198720, 48],
    [220320, 72], [298080, 72],
    [514079, null], [514080, 168], [695520, 168], [695521, null],
  ];
  for (const [age, expected] of table) assert.equal(checkpointForAge(age), expected, `age ${age}`);
  assert.equal(checkpointForAge(null), null);
  assert.equal(checkpointForAge(-1), null);
});

test("backfill is the first observation of a post older than 1.15 h (4140 s)", () => {
  assert.equal(isBackfill(4140, false), false);
  assert.equal(isBackfill(4141, false), true);
  assert.equal(isBackfill(21600, false), true, "6 h old, first sight: SQL 21600|6|true");
  assert.equal(isBackfill(21600, true), false, "a later observation of the same post is not a backfill");
  assert.equal(isBackfill(1800, false), false, "30 minutes old: 1800|null|false");
  assert.equal(isBackfill(null, false), false);
  assert.deepEqual(timingFor({ publishedAt: at(-min(360)), observedAt: at(0), hasEarlierObservation: false }), { ageSeconds: 21600, checkpointHours: 6, isBackfill: true });
  assert.deepEqual(timingFor({ publishedAt: at(-min(30)), observedAt: at(0), hasEarlierObservation: false }), { ageSeconds: 1800, checkpointHours: null, isBackfill: false });
  assert.deepEqual(timingFor({ publishedAt: at(-min(65)), observedAt: at(0), hasEarlierObservation: false }), { ageSeconds: 3900, checkpointHours: 1, isBackfill: false });
  assert.deepEqual(timingFor({ publishedAt: null, observedAt: at(0), hasEarlierObservation: false }), { ageSeconds: null, checkpointHours: null, isBackfill: false });
});

test("a window is due at publication + h and closes 0.15 h later", () => {
  const w = checkpointWindow(at(0), 1)!;
  assert.equal(w.dueAt, at(min(60)));
  assert.equal(w.windowEnd, at(min(69)));
  assert.equal(checkpointWindow(at(0), 168)!.windowEnd, at(min(168 * 60 + 1512)));
  assert.equal(checkpointWindow(null, 6), null);
});

test("plan at first sight: only checkpoints whose window has not closed (SQL: now <= window end)", () => {
  const hours = (published: number, now = 0) => checkpointsToPlan(at(published), at(now)).map(w => w.checkpointHours);
  assert.deepEqual(hours(-min(360)), [6, 12, 24, 48, 72, 168], "6 h old post: '6:done,12..168'");
  assert.deepEqual(hours(-min(30)), [1, 3, 6, 12, 24, 48, 72, 168], "30 minute old post gets all eight");
  assert.deepEqual(hours(-min(65)), [1, 3, 6, 12, 24, 48, 72, 168], "65 minute old post: 1 h is due and open for 4 more minutes");
  assert.deepEqual(hours(-min(200)), [3, 6, 12, 24, 48, 72, 168], "200 minute old post starts at 3 h");
  assert.deepEqual(hours(-min(69)), [1, 3, 6, 12, 24, 48, 72, 168], "now == window end is still planned");
  assert.deepEqual(hours(-min(69) - 1), [3, 6, 12, 24, 48, 72, 168], "one millisecond later it is not");
  assert.deepEqual(hours(-(168 * 60 + 1512) * 60_000), [168]);
  assert.deepEqual(hours(-(168 * 60 + 1512) * 60_000 - 1), []);
  assert.deepEqual(checkpointsToPlan(null, at(0)), [], "no publication time, no plan");
  assert.deepEqual(checkpointsToPlan(at(-min(30)), at(0), { removed: true }), [], "a removed post is not planned");
});

const check = (externalId: string, publishedAgoMin: number, h: number, extra: Partial<PlanCheck> = {}): PlanCheck => ({
  externalId, checkpointHours: h, dueAt: at(-min(publishedAgoMin) + h * 3_600_000), ...extra,
});

test("a check is due from its due time to its window end, then missed (SQL: due_at <= now AND window_end >= now)", () => {
  const c = check("A", 0, 3);
  assert.equal(checkTiming(c, at(min(179))), "waiting");
  assert.equal(checkTiming(c, at(min(180))), "due");
  assert.equal(checkTiming(c, at(min(207))), "due", "3 h + 27 minutes is the last due minute");
  assert.equal(checkTiming(c, at(min(207) + 1)), "missed");
  const rows: PlanCheck[] = [c, { ...c, externalId: "B", status: "done" }, { ...c, externalId: "C", status: "missed" }, { ...c, externalId: "D", status: "skipped_budget" }];
  assert.deepEqual(dueChecks(rows, at(min(190))).map(x => x.externalId), ["A"]);
  assert.deepEqual(missedChecks(rows, at(min(300))).map(x => x.externalId), ["A"], "only planned rows can be missed");
});

test("the 200 minute old post of SQL section 12: 3 h is due at 3 h and missed an hour later", () => {
  // Published 200 minutes before `now`. Its 3 h check is due now (20 minutes past due, inside the window).
  const c = check("VIDOBSERV02", 200, 3);
  assert.equal(checkTiming(c, at(0)), "due");
  assert.equal(checkTiming(c, at(min(60))), "missed", "an hour later the window (3 h + 15 %) has passed");
  const one = check("VIDOBSERV01", 65, 1);
  assert.equal(checkTiming(one, at(0)), "due");
  assert.deepEqual(selectDueIds([one, c], at(0)).ids, ["VIDOBSERV01", "VIDOBSERV02"].sort((a, b) => {
    // The 1 h window (published 65 min ago) closes at +4 min; the 3 h window at +7 min: the 1 h check goes first.
    return a === "VIDOBSERV01" ? -1 : 1;
  }));
});

test("priority: common before extra, the window that closes first, then the smaller checkpoint, then the id", () => {
  const rows: PlanCheck[] = [
    check("late", 0, 6), check("soon", 0, 1), check("extra-soon", 0, 1, { kind: "extra" }), check("b", 0, 3), check("a", 0, 3),
  ];
  const order = prioritizeChecks(rows).map(r => r.externalId);
  assert.deepEqual(order, ["soon", "a", "b", "late", "extra-soon"]);
  assert.deepEqual(rows.map(r => r.externalId), ["late", "soon", "extra-soon", "b", "a"], "the input is not changed");
});

test("selection: distinct ids, at most 50, bounded by batch and calls, deferred ids reported", () => {
  const many: PlanCheck[] = Array.from({ length: 60 }, (_, i) => check(`id${String(i).padStart(2, "0")}`, 0, 1, { dueAt: at(-min(5) + i) }));
  const picked = selectDueIds(many, at(0));
  assert.equal(picked.ids.length, 50);
  assert.equal(picked.deferredIds.length, 10);
  assert.deepEqual(picked.ids.slice(0, 2), ["id00", "id01"], "earliest window end first");
  const tiktok = selectDueIds(many, at(0), { batchSize: 20 });
  assert.equal(tiktok.ids.length, 20);
  assert.equal(selectDueIds(many, at(0), { batchSize: 20, maxCalls: 2 }).ids.length, 40);
  assert.equal(selectDueIds(many, at(0), { maxCalls: 0 }).ids.length, 0, "no calls left: nothing is selected");
  assert.equal(selectDueIds(many, at(0), { maxIds: 7 }).ids.length, 7);
  // One post with two late checks is read once.
  const twice = selectDueIds([check("P", 190, 3), check("P", 190, 1, { dueAt: at(-min(130)) })], at(0));
  assert.deepEqual(twice.ids, ["P"]);
  // Not yet due, closed and answered checks are never selected.
  const none = selectDueIds([check("w", 0, 3), check("done", 0, 1, { status: "done", dueAt: at(-min(5)) })], at(0));
  assert.deepEqual(none.ids, []);
});
