import assert from "node:assert/strict";
import test from "node:test";
import { combinedOptInSource, envOptInSource, parseLocationIdList, studioOptInSource, type TrendsOptInSource } from "./opt-in";

const read = (env: Record<string, string | undefined>, locationId = "loc_a") => envOptInSource(env).read("estio", locationId);

test("opt-in is off when the env is empty", async () => {
  assert.deepEqual(await read({}), { enabled: false });
});

test("opt-in needs the exact value 1, not true or yes", async () => {
  for (const v of ["true", "yes", "on", "0", "", " 1", "1 "]) {
    assert.deepEqual(await read({ STUDIO_TRENDS_ENABLED: v, STUDIO_TRENDS_LOCATION_IDS: "loc_a" }), { enabled: false }, v);
  }
});

test("opt-in is off when the switch is on but the Location is not listed or the list is missing", async () => {
  assert.deepEqual(await read({ STUDIO_TRENDS_ENABLED: "1" }), { enabled: false });
  assert.deepEqual(await read({ STUDIO_TRENDS_ENABLED: "1", STUDIO_TRENDS_LOCATION_IDS: "loc_b,loc_c" }), { enabled: false });
  assert.deepEqual(await read({ STUDIO_TRENDS_ENABLED: "1", STUDIO_TRENDS_LOCATION_IDS: "" }), { enabled: false });
});

test("opt-in is off when the Location is listed but the switch is not on", async () => {
  assert.deepEqual(await read({ STUDIO_TRENDS_LOCATION_IDS: "loc_a" }), { enabled: false });
});

test("opt-in is on for a listed Location, trimming spaces and ignoring empty entries", async () => {
  const env = { STUDIO_TRENDS_ENABLED: "1", STUDIO_TRENDS_LOCATION_IDS: " loc_b , ,loc_a,, " };
  assert.deepEqual(await read(env), { enabled: true });
  assert.deepEqual(await read(env, "loc_b"), { enabled: true });
  assert.deepEqual(await read(env, "loc_c"), { enabled: false });
  assert.deepEqual(await read(env, ""), { enabled: false });
});

test("ids longer than 255 characters are ignored", async () => {
  const long = "x".repeat(256);
  assert.equal(parseLocationIdList(`${long},ok`).size, 1);
  assert.deepEqual(await read({ STUDIO_TRENDS_ENABLED: "1", STUDIO_TRENDS_LOCATION_IDS: long }, long), { enabled: false });
});

test("the default source reads the real env, which has Trends off in tests", async () => {
  const saved = [process.env.STUDIO_TRENDS_ENABLED, process.env.STUDIO_TRENDS_LOCATION_IDS];
  delete process.env.STUDIO_TRENDS_ENABLED; delete process.env.STUDIO_TRENDS_LOCATION_IDS;
  try { assert.deepEqual(await envOptInSource().read("estio", "loc_a"), { enabled: false }); }
  finally { if (saved[0] !== undefined) process.env.STUDIO_TRENDS_ENABLED = saved[0]; if (saved[1] !== undefined) process.env.STUDIO_TRENDS_LOCATION_IDS = saved[1]; }
});

const on: TrendsOptInSource = { read: async () => ({ enabled: true }) };
const off: TrendsOptInSource = { read: async () => ({ enabled: false }) };
const failing: TrendsOptInSource = { read: async () => { throw new Error("db down"); } };
function counting(source: TrendsOptInSource) {
  let reads = 0;
  return { source: { read: (app: "estio" | "substo", id: string) => { reads++; return source.read(app, id); } } as TrendsOptInSource, reads: () => reads };
}

test("combined opt-in needs the env kill switch AND the Location switch", async () => {
  assert.deepEqual(await combinedOptInSource(on, on).read("estio", "loc_a"), { enabled: true });
  assert.deepEqual(await combinedOptInSource(on, off).read("estio", "loc_a"), { enabled: false });
  assert.deepEqual(await combinedOptInSource(off, on).read("estio", "loc_a"), { enabled: false });
  assert.deepEqual(await combinedOptInSource(off, off).read("estio", "loc_a"), { enabled: false });
});

test("combined opt-in does not read the database when the env kill switch denies", async () => {
  const db = counting(on);
  assert.deepEqual(await combinedOptInSource(envOptInSource({}), db.source).read("estio", "loc_a"), { enabled: false });
  assert.equal(db.reads(), 0);
  const env = { STUDIO_TRENDS_ENABLED: "1", STUDIO_TRENDS_LOCATION_IDS: "loc_a" };
  assert.deepEqual(await combinedOptInSource(envOptInSource(env), db.source).read("estio", "loc_a"), { enabled: true });
  assert.deepEqual(await combinedOptInSource(envOptInSource(env), db.source).read("estio", "loc_b"), { enabled: false });
  assert.equal(db.reads(), 1);
});

test("a database failure propagates so the authority can deny", async () => {
  await assert.rejects(combinedOptInSource(on, failing).read("estio", "loc_a"));
  assert.deepEqual(await combinedOptInSource(off, failing).read("estio", "loc_a"), { enabled: false });
});

test("the Location switch reads its own row: missing row, off row and on row", async () => {
  const seen: unknown[][] = [];
  const dbWith = (row: { enabled: boolean } | null) => ({ one: async (query: { values: unknown[] }) => { seen.push(query.values); return row; } }) as never;
  assert.deepEqual(await studioOptInSource(dbWith(null)).read("estio", "loc_a"), { enabled: false });
  assert.deepEqual(await studioOptInSource(dbWith({ enabled: false })).read("estio", "loc_a"), { enabled: false });
  assert.deepEqual(await studioOptInSource(dbWith({ enabled: true })).read("substo", "loc_a"), { enabled: true });
  assert.deepEqual(seen[2], ["loc_a", "substo"]);
  assert.deepEqual(await studioOptInSource(dbWith({ enabled: true })).read("estio", ""), { enabled: false });
  assert.equal(seen.length, 3);
});
