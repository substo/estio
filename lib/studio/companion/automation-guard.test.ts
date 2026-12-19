import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { recommendedYoutubePacing } from "../automation-policy";
import { createAutomationGuard, fileAutomationStore, PlatformRestriction, retryAfterTime, type AutomationStore } from "./automation-guard";
import { youtubeRestriction } from "./youtube-restriction";

const minute = 60_000;
const hour = 60 * minute;
const signal = () => new AbortController().signal;
const work = async () => "ran";

test("rolling history survives settings changes and comments have a separate allowance", async () => {
  let now = hour;
  let policy = { ...recommendedYoutubePacing, commentsPerHour: 3 };
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => policy });
  const first = guard.session("comments");
  await guard.run(first, signal(), work);
  // A second collector in the same fetch counts as part of the same job.
  await guard.run(first, signal(), work);
  assert.deepEqual(guard.hold("media"), { reason: "minimum_spacing", retryAt: hour + minute });
  now += minute;
  await guard.run(guard.session("comments"), signal(), work);
  now += minute;
  await guard.run(guard.session("comments"), signal(), work);
  policy = { ...policy, commentsPerHour: 1 };
  assert.deepEqual(guard.hold("comments"), { reason: "hourly_limit", retryAt: 2 * hour + 2 * minute });
  now += minute;
  assert.equal(guard.hold("media"), null);
  await guard.run(guard.session("media"), signal(), work);
  policy = { ...policy, commentsPerHour: 4, spacingSeconds: 30 };
  assert.deepEqual(guard.hold("comments"), { reason: "minimum_spacing", retryAt: now + 30_000 });
  now += 30_000;
  await guard.run(guard.session("comments"), signal(), work);
  policy = { ...policy, commentsPerHour: 1 };
  now += hour;
  assert.equal(guard.hold("comments"), null);
});

test("overlapping admissions serialize and do not spend a slot for a local hold", async () => {
  let now = hour;
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => recommendedYoutubePacing });
  let finish!: () => void;
  let started!: () => void;
  const active = new Promise<void>(resolve => { started = resolve; });
  const release = new Promise<void>(resolve => { finish = resolve; });
  const first = guard.run(guard.session("comments"), signal(), async () => { started(); await release; });
  await active;
  const second = guard.run(guard.session("media"), signal(), async () => assert.fail("overlap"));
  now += 1000;
  finish();
  await first;
  await assert.rejects(second, { code: "automation_minimum_spacing" });
  now += minute;
  await guard.run(guard.session("media"), signal(), work);
  now += minute;
  assert.equal(guard.hold("media"), null, "the refused lease used none of the media allowance");
});

test("a rate limit respects Retry-After, escalates on repeats, and survives a restart", async () => {
  let now = Date.UTC(2026, 11, 19, 12);
  let snapshot: Awaited<ReturnType<AutomationStore["read"]>>;
  const store: AutomationStore = {
    read: async () => structuredClone(snapshot ?? { version: 1, starts: { comments: [], media: [] }, last: null, rateLimit: null, verification: false }),
    write: async state => { snapshot = structuredClone(state); },
    acquire: async () => async () => {},
  };
  const build = () => createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => recommendedYoutubePacing, store });
  let guard = build();
  const hinted = now + 45 * minute;
  const refusal = new PlatformRestriction("rate_limit", new Date(hinted).toUTCString());
  await assert.rejects(guard.run(guard.session("comments"), signal(), async () => { throw refusal; }), { code: "automation_rate_limit" });
  guard = build();
  await guard.refresh();
  assert.deepEqual(guard.hold("media"), { reason: "rate_limit", retryAt: hinted });
  await assert.rejects(guard.run(guard.session("media"), signal(), async () => assert.fail("must not probe")), { code: "automation_rate_limit" });
  now = hinted;
  await assert.rejects(guard.run(guard.session("media"), signal(), async () => { throw new PlatformRestriction("rate_limit", "15"); }), {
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
  const build = () => createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => recommendedYoutubePacing, store });
  try {
    let guard = build();
    await assert.rejects(guard.run(guard.session("comments"), signal(), async () => { throw new PlatformRestriction("verification"); }), {
      code: "automation_verification", retryable: false,
    });
    now += 7 * 24 * hour;
    guard = build();
    await guard.refresh();
    assert.deepEqual(guard.hold("media"), { reason: "verification" });
    await assert.rejects(guard.run(guard.session("media"), signal(), async () => assert.fail("verification probe")), { code: "automation_verification" });
    assert.equal(await build().resumeVerification(), true);
    await guard.refresh();
    assert.equal(guard.hold("media"), null);
    assert.equal(await guard.resumeVerification(), false);

    const locked = await store.acquire();
    assert.ok(locked);
    try {
      await assert.rejects(guard.run(guard.session("media"), signal(), async () => assert.fail("second lock")), { code: "automation_busy" });
    } finally { await locked(); }

    await writeFile(join(directory, "automation-youtube.json"), "invalid json");
    await assert.rejects(guard.run(guard.session("media"), signal(), async () => assert.fail("invalid history")), { code: "automation_storage" });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("the reported retry waits for both the platform and the configured hourly limit", async () => {
  const now = hour;
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now,
    policy: () => ({ ...recommendedYoutubePacing, commentsPerHour: 1 }) });
  await assert.rejects(guard.run(guard.session("comments"), signal(), async () => { throw new PlatformRestriction("rate_limit"); }), {
    code: "automation_rate_limit", retryAfterSeconds: 3600,
  });
  assert.deepEqual(guard.hold("comments"), { reason: "rate_limit", retryAt: now + hour });
  assert.deepEqual(guard.hold("media"), { reason: "rate_limit", retryAt: now + 30 * minute });
});

test("resuming verification keeps a simultaneous Retry-After restriction", async () => {
  let now = hour;
  const guard = createAutomationGuard({ platform: "YouTube", now: () => now, policy: () => recommendedYoutubePacing });
  await assert.rejects(guard.run(guard.session("comments"), signal(), async () => {
    throw youtubeRestriction("ERROR: HTTP Error 429: CAPTCHA\nRetry-After: 2400");
  }), { code: "automation_verification" });
  now += minute;
  assert.equal(await guard.resumeVerification(), true);
  assert.deepEqual(guard.hold("comments"), { reason: "rate_limit", retryAt: hour + 40 * minute });
});
