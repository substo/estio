import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { automationHistoryLimit, automationWorkloadBounds, recommendedAutomationPacing, type AutomationBucket, type AutomationWorkload } from "../automation-policy";
import { createAutomationGuard, fileAutomationStore, PlatformRestriction, retryAfterTime, type AutomationGuard, type AutomationStore } from "./automation-guard";
import { youtubeRestriction } from "./youtube-restriction";

const minute = 60_000;
const hour = 60 * minute;
const signal = () => new AbortController().signal;
const work = async () => "ran";
const fixed = { ...recommendedAutomationPacing, minIntervalSeconds: 60, maxIntervalSeconds: 60 };
const run = <T>(guard: AutomationGuard, bucket: AutomationBucket, perform: (measure: (work: Partial<AutomationWorkload>) => void) => Promise<T>) =>
  guard.job(bucket, signal(), request => request(signal(), perform));


test("rolling history survives settings changes and comments have a separate allowance", async () => {
  let now = hour;
  let policy = { ...fixed, commentsPerHour: 3 };
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => policy });
  await guard.job("comments", signal(), async request => {
    await request(signal(), work);
    await request(signal(), work);
  });
  assert.deepEqual(guard.hold("media"), { reason: "minimum_spacing", retryAt: hour + minute });
  now += minute;
  await run(guard, "comments", work);
  now += minute;
  await run(guard, "comments", work);
  policy = { ...policy, commentsPerHour: 1 };
  assert.deepEqual(guard.hold("comments"), { reason: "hourly_limit", retryAt: 2 * hour + 2 * minute });
  now += minute;
  assert.equal(guard.hold("media"), null);
  await run(guard, "media", work);
  policy = { ...policy, commentsPerHour: 4, minIntervalSeconds: 30, maxIntervalSeconds: 30 };
  assert.deepEqual(guard.hold("comments"), { reason: "minimum_spacing", retryAt: now + 30_000 });
  now += 30_000;
  await run(guard, "comments", work);
  policy = { ...policy, commentsPerHour: 1 };
  now += hour;
  assert.equal(guard.hold("comments"), null);
});

test("overlapping admissions serialize and do not spend a slot for a local hold", async () => {
  let now = hour;
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => fixed });
  let finish!: () => void;
  let started!: () => void;
  const active = new Promise<void>(resolve => { started = resolve; });
  const release = new Promise<void>(resolve => { finish = resolve; });
  const first = run(guard, "comments", async () => { started(); await release; });
  await active;
  const second = run(guard, "media", async () => assert.fail("overlap"));
  now += 1000;
  finish();
  await first;
  await assert.rejects(second, { code: "automation_minimum_spacing" });
  now += minute;
  await run(guard, "media", work);
  now += minute;
  assert.equal(guard.hold("media"), null, "the refused lease used none of the media allowance");
});

test("a rate limit respects Retry-After, escalates on repeats, and survives a restart", async () => {
  let now = Date.UTC(2026, 11, 19, 12);
  let snapshot: Awaited<ReturnType<AutomationStore["read"]>>;
  const store: AutomationStore = {
    read: async () => structuredClone(snapshot ?? { version: 2, starts: { comments: [], background: [], media: [], legacyMedia: [] }, last: null, rateLimit: null, verification: false, recent: [] }),
    write: async state => { snapshot = structuredClone(state); },
    acquire: async () => async () => {},
  };
  const build = () => createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => fixed, store });
  let guard = build();
  const hinted = now + 45 * minute;
  const refusal = new PlatformRestriction("rate_limit", new Date(hinted).toUTCString());
  await assert.rejects(run(guard, "comments", async () => { throw refusal; }), { code: "automation_rate_limit" });
  guard = build();
  await guard.refresh();
  assert.deepEqual(guard.hold("media"), { reason: "rate_limit", retryAt: hinted });
  await assert.rejects(run(guard, "media", async () => assert.fail("must not probe")), { code: "automation_rate_limit" });
  now = hinted;
  await assert.rejects(run(guard, "media", async () => { throw new PlatformRestriction("rate_limit", "15"); }), {
    code: "automation_rate_limit", retryAfterSeconds: 3600,
  });
  assert.equal(retryAfterTime("120", now), now + 2 * minute);
  assert.equal(retryAfterTime("invalid", now), 0);
  assert.equal(youtubeRestriction("ERROR: HTTP Error 429\nRetry-After: 240")?.retryAfter, "240");
});

test("verification persists in the Mac store and only an explicit resume clears it", { skip: process.platform !== "darwin" }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "estio-automation-"));
  let now = hour;
  const store = fileAutomationStore(directory, "youtube");
  const build = () => createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => fixed, store });
  try {
    let guard = build();
    await assert.rejects(run(guard, "comments", async () => { throw new PlatformRestriction("verification"); }), {
      code: "automation_verification", retryable: false,
    });
    now += 7 * 24 * hour;
    guard = build();
    await guard.refresh();
    assert.deepEqual(guard.hold("media"), { reason: "verification" });
    await assert.rejects(run(guard, "media", async () => assert.fail("verification probe")), { code: "automation_verification" });
    assert.equal(await build().resumeVerification(), true);
    await guard.refresh();
    assert.equal(guard.hold("media"), null);
    assert.equal(await guard.resumeVerification(), false);

    const locked = await store.acquire();
    assert.ok(locked);
    try {
      await assert.rejects(run(guard, "media", async () => assert.fail("second lock")), { code: "automation_busy" });
    } finally { await locked(); }

    await writeFile(join(directory, "automation-youtube.json"), "invalid json");
    await assert.rejects(run(guard, "media", async () => assert.fail("invalid history")), { code: "automation_storage" });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("the reported retry waits for both the platform and the configured hourly limit", async () => {
  const now = hour;
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now,
    policy: () => ({ ...fixed, commentsPerHour: 1 }) });
  await assert.rejects(run(guard, "comments", async () => { throw new PlatformRestriction("rate_limit"); }), {
    code: "automation_rate_limit", retryAfterSeconds: 3600,
  });
  assert.deepEqual(guard.hold("comments"), { reason: "rate_limit", retryAt: now + hour });
  assert.deepEqual(guard.hold("media"), { reason: "rate_limit", retryAt: now + 30 * minute });
});

test("resuming verification keeps a simultaneous Retry-After restriction", async () => {
  let now = hour;
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => fixed });
  await assert.rejects(run(guard, "comments", async () => {
    throw youtubeRestriction("ERROR: HTTP Error 429: CAPTCHA\nRetry-After: 2400");
  }), { code: "automation_verification" });
  now += minute;
  assert.equal(await guard.resumeVerification(), true);
  assert.deepEqual(guard.hold("comments"), { reason: "rate_limit", retryAt: hour + 40 * minute });
});

test("an idle job starts immediately and its bounded elapsed interval starts at job completion", async () => {
  let now = hour;
  let snapshot: Awaited<ReturnType<AutomationStore["read"]>> = {
    version: 2, starts: { comments: [], background: [], media: [], legacyMedia: [] }, last: null, rateLimit: null, verification: false, recent: [],
  };
  const store: AutomationStore = {
    read: async () => structuredClone(snapshot),
    write: async state => { snapshot = structuredClone(state); },
    acquire: async () => async () => {},
  };
  const build = () => createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => recommendedAutomationPacing, store });
  let guard = build();
  await guard.refresh();
  assert.equal(guard.hold("comments"), null);
  await guard.job("comments", signal(), async request => {
    await request(signal(), async measure => {
      measure({ rows: 1_000_000, requests: 100_000, operations: Number.POSITIVE_INFINITY });
      now += 10_000;
    });
    now += 180_000;
    await request(signal(), async measure => {
      measure({ operations: 2 });
      now += 5_000;
    });
    now += 240_000;
  });
  const expected = { reason: "minimum_spacing", retryAt: now + minute };
  assert.deepEqual(guard.hold("comments"), expected);
  assert.deepEqual(guard.recent()[0], {
    event: "completed", at: now, bucket: "comments",
    workload: { rows: automationWorkloadBounds.rows, requests: automationWorkloadBounds.requests, operations: 2, durationMs: 15_000 },
  });
  assert.equal(snapshot.starts.comments.length, 1);
  // Reading for 45 seconds consumes that much of the same stable retry interval.
  now += 45_000;
  guard = build();
  await guard.refresh();
  for (const bucket of ["comments", "media", "background"] as const) assert.deepEqual(guard.hold(bucket), expected);
  assert.equal(expected.retryAt - now, 15_000);
  now += 15_000;
  assert.equal(guard.hold("comments"), null);
  await run(guard, "comments", work);
  assert.deepEqual(guard.hold("comments"), { reason: "minimum_spacing", retryAt: now + 1000 });
});

test("uncapped comments keep bounded history and cannot use either bounded queue's allowance", async () => {
  let now = hour;
  let policy = { ...recommendedAutomationPacing, backgroundPerHour: 1, mediaPerHour: 1 };
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => policy });
  await run(guard, "background", work);
  now += 1000;
  await run(guard, "media", work);
  now += 1000;
  for (let i = 0; i < 80; i++) {
    await run(guard, "comments", work);
    now += 1000;
  }
  assert.equal(guard.hold("comments"), null);
  assert.deepEqual(guard.hold("background"), { reason: "hourly_limit", retryAt: 2 * hour });
  assert.deepEqual(guard.hold("media"), { reason: "hourly_limit", retryAt: 2 * hour + 1000 });
  assert.equal(guard.recent().length, automationHistoryLimit);
  policy = { ...policy, commentsPerHour: 1 };
  assert.deepEqual(guard.hold("comments"), { reason: "hourly_limit", retryAt: now - 1000 + hour });
});

test("saved work and a local setup hold spend no network slot", async () => {
  const guard = createAutomationGuard({ platform: "YouTube", policy: () => fixed });
  assert.equal(await guard.job("media", signal(), async () => "cached"), "cached");
  await assert.rejects(guard.job("media", signal(), request => request(signal(), async () => assert.fail("requests prohibited"),
    () => { throw new Error("outside working hours"); })), /outside working hours/);
  assert.equal(guard.recent().length, 0);
  assert.equal(guard.hold("media"), null);
});

test("a local gate change while saving admission spends no slot and starts no network work", async () => {
  let processing = true;
  let snapshot: Awaited<ReturnType<AutomationStore["read"]>> = {
    version: 2, starts: { comments: [], background: [], media: [], legacyMedia: [] }, last: null, rateLimit: null, verification: false, recent: [],
  };
  const store: AutomationStore = {
    read: async () => structuredClone(snapshot),
    write: async state => {
      snapshot = structuredClone(state);
      if (state.last?.active) processing = false;
    },
    acquire: async () => async () => {},
  };
  const guard = createAutomationGuard({ platform: "YouTube", policy: () => fixed, store });
  await assert.rejects(guard.job("media", signal(), request => request(signal(), async () => assert.fail("requests prohibited"),
    () => { if (!processing) throw new Error("outside working hours"); })), /outside working hours/);
  assert.deepEqual(snapshot.starts.media, []);
  assert.equal(snapshot.last, null);
  assert.equal(guard.hold("media"), null);
  assert.deepEqual(guard.recent(), []);
});

test("v1 on-disk interrupted work and protection survive upgrade", async () => {
  const directory = await mkdtemp(join(tmpdir(), "estio-automation-v1-"));
  const at = hour;
  let now = at + 1000;
  try {
    await writeFile(join(directory, "automation-youtube.json"), JSON.stringify({
      version: 1, starts: { comments: [], media: [at] },
      last: { session: "aaaa0000-0000-4000-8000-000000000001", at, active: true },
      rateLimit: { at, until: at + 2 * minute, strikes: 1 }, verification: false,
    }), { mode: 0o600 });
    const guard = createAutomationGuard({ platform: "YouTube", policy: () => fixed, now: () => now,
      store: fileAutomationStore(directory, "youtube") });
    await guard.refresh();
    assert.deepEqual(guard.hold("background"), { reason: "rate_limit", retryAt: at + hour });
    now = at + 3 * minute;
    assert.deepEqual(guard.hold("media"), { reason: "interrupted", retryAt: at + hour });
    assert.equal(guard.hold("background")?.reason, "interrupted");
    now = at + hour;
    assert.equal(guard.hold("media"), null);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("an explicit legacy media cap still covers the combined background and media work", async () => {
  let now = hour;
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now,
    policy: () => ({ ...fixed, legacySharedMediaPerHour: 2 }) });
  await run(guard, "background", work);
  now += minute;
  await run(guard, "media", work);
  now += minute;
  const expected = { reason: "hourly_limit", retryAt: 2 * hour };
  assert.deepEqual(guard.hold("background"), expected);
  assert.deepEqual(guard.hold("media"), expected);
  assert.equal(guard.hold("comments"), null);
});

test("completion evidence survives restart and stays with the recording pairing while restrictions remain shared", { skip: process.platform !== "darwin" }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "estio-automation-pairing-"));
  const first = "aaaa0000-0000-4000-8000-000000000001";
  const second = "aaaa0000-0000-4000-8000-000000000002";
  const store = fileAutomationStore(directory, "youtube");
  let now = hour;
  let version = 1;
  const build = (deviceId: string) => createAutomationGuard({
    platform: "YouTube", deviceId, configVersion: () => version,
    policy: () => version === 1 ? fixed : recommendedAutomationPacing, now: () => now, store,
  });
  try {
    // Start from the 113 state shape. It has no device ID for previous activity.
    const old = createAutomationGuard({ platform: "YouTube", store, now: () => now, policy: () => fixed });
    await run(old, "background", work);
    const guard = build(first);
    await guard.refresh();
    assert.deepEqual(guard.recent(), []);
    assert.equal(guard.completion(), null);
    assert.deepEqual(guard.hold("comments"), { reason: "minimum_spacing", retryAt: now + minute });
    now += minute;
    await run(guard, "comments", async measure => { measure({ rows: 125 }); });
    const saved = guard.completion();
    assert.deepEqual(saved, { at: now, bucket: "comments", minIntervalSeconds: 60, maxIntervalSeconds: 60,
      configVersion: 1, workload: { rows: 125, requests: 0, operations: 0, durationMs: 0 } });
    version++;
    const restarted = build(first);
    await restarted.refresh();
    assert.deepEqual(restarted.completion(), saved);
    assert.equal(restarted.recent().length, 1);
    assert.doesNotMatch(JSON.stringify(restarted.recent()), /deviceId|aaaa0000/);
    assert.deepEqual(restarted.hold("media"), { reason: "minimum_spacing", retryAt: now + 31_000 });
    now += minute;
    await assert.rejects(run(restarted, "media", async measure => {
      measure({ operations: 1 });
      throw new PlatformRestriction("rate_limit");
    }), { code: "automation_rate_limit" });
    assert.equal(restarted.completion()?.workload.operations, 1);
    assert.equal(restarted.completion()?.configVersion, 2);
    const pairedAgain = build(second);
    await pairedAgain.refresh();
    assert.deepEqual(pairedAgain.recent(), []);
    assert.equal(pairedAgain.completion(), null);
    assert.equal(pairedAgain.hold("media")?.reason, "rate_limit");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
