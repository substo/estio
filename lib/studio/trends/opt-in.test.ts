import assert from "node:assert/strict";
import test from "node:test";
import { envOptInSource, parseLocationIdList } from "./opt-in";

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
