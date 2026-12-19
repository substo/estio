import assert from "node:assert/strict";
import { mock, test } from "node:test";
import {
  completionInterval, defaultAutomationSettings, recommendedAutomationPacing, type AutomationConfig, type AutomationReport,
} from "./automation-policy";
import { automationDashboardPath, explainAutomationDelay, spacingClock } from "./automation-dashboard";

const now = Date.UTC(2026, 11, 19, 12);
const at = now - 12_500;
const workload = { rows: 125, requests: 10, operations: 10, durationMs: 1200 };
const completion = { at, bucket: "comments" as const, workload, minIntervalSeconds: 2, maxIntervalSeconds: 22, configVersion: 3 };
const config: AutomationConfig = { version: 4, value: defaultAutomationSettings };
const report: Extract<AutomationReport, { protocol: 2 }> = {
  protocol: 2, configVersion: 4,
  youtube: { comments: null, background: null, media: null, running: null, recent: [], completion },
};

test("a policy change preserves historical interval and uses the new limits only after acknowledgment", () => {
  const pending = explainAutomationDelay(report.youtube, config, 3, true, now);
  assert.equal(pending?.atCompletion?.intervalMs, 12_000);
  assert.equal(pending?.atCompletion?.eligibleAt, at + 12_000);
  assert.equal(pending?.current, null);
  assert.equal(pending?.reason, "pending");
  const youtube = { ...report.youtube, media: { reason: "rate_limit" as const, retryAt: now + 3_600_000 } };
  const delay = explainAutomationDelay(youtube, config, 4, true, now);
  assert.equal(delay?.atCompletion?.configVersion, 3);
  assert.deepEqual(delay?.current, {
    minIntervalSeconds: 1, maxIntervalSeconds: 60, configVersion: 4, ratio: 0.5, dominant: ["rows", "operations"],
    intervalMs: 31_000, eligibleAt: at + 31_000, elapsedMs: 12_500, creditedMs: 12_500, remainingMs: 18_500,
  });
  assert.deepEqual(spacingClock(at, 31_000, now + 60_000), { elapsedMs: 72_500, creditedMs: 31_000, remainingMs: 0 });
  assert.equal(explainAutomationDelay(youtube, config, 4, false, now)?.reason, "offline");
  assert.equal(explainAutomationDelay({ ...youtube, running: "media" }, config, 4, true, now)?.reason, "running");
  assert.equal(explainAutomationDelay(youtube, config, 4, true, at - 1), null);
  const conflict = { ...youtube, completion: { ...completion, configVersion: 4 } };
  assert.equal(explainAutomationDelay(conflict, config, 4, true, now)?.reason, "unconfirmed");
});

test("113 requires matching spacing evidence and never supplies a historical policy", () => {
  const recent = [{ at, event: "failed" as const, workload, bucket: "comments" as const }];
  const youtube = { ...report.youtube, completion: undefined, recent };
  const explain = (input: typeof report.youtube) => explainAutomationDelay(input, config, 4, true, now);
  assert.equal(explain(youtube)?.reason, "unconfirmed");
  const matching = { ...youtube, comments: { reason: "minimum_spacing" as const, retryAt: at + 31_000 } };
  assert.equal(explain(matching)?.atCompletion, null);
  assert.equal(explain(matching)?.current?.eligibleAt, at + 31_000);
  assert.equal(explain({ ...matching, comments: { ...matching.comments, retryAt: now + 1 } })?.current, null);
  assert.equal(explain({ ...matching, recent: [{ at: now, event: "verification", bucket: "media" }, ...recent] }), null);
  assert.equal(explain({ ...matching, completion: null }), null);
  assert.equal(explain({ ...youtube, recent: [] }), null);
  assert.equal(completionInterval(recommendedAutomationPacing, null).intervalMs, 60_000);
  for (const [key, count] of Object.entries({ requests: 100, operations: 20, rows: 250, durationMs: 120_000 })) {
    const interval = completionInterval(recommendedAutomationPacing, { ...workload, [key]: count });
    assert.equal(interval.intervalMs, 60_000);
    assert.deepEqual(interval.dominant, [key]);
  }
});

const iso = (time: number) => new Date(time).toISOString();
const mac = {
  id: "mac", name: "Mac", created_at: iso(now - 100_000), seen_at: iso(now), paused: false, processing_enabled: true,
  allowed_kinds: ["studio.source_details", "studio.video_transcribe"], setup_applied: true, transcription: true,
  hours: { start: "20:00", end: "06:00", timeZone: "Asia/Nicosia", token: "secret" },
  report: {
    handlers: ["studio.source_details", "studio.video_transcribe"], sourceDetailsReady: true, sourceCommentsVersion: 1,
    videoReady: true, automation: report, secret: "secret",
  },
};
const job = {
  id: "one", device_id: mac.id, created_at: iso(at), run_after: iso(now + 5000), status: "queued",
  kind: "studio.source_details", mode: "comments", manual: true, marker: null, payload: "secret",
};
let active: string | null = "fixture";
let access: { locationId: string; app: string; role: string; userId: string } | null = null;
let snapshot: unknown;
let reads = 0;
mock.module("server-only", {});
mock.module("@/lib/auth/tenant-context", { namedExports: { resolveTenantContext: async () => ({ locationId: active }) } });
mock.module("./access", { namedExports: { getStudioAccess: async () => access } });
mock.module("./automation-settings", { namedExports: { readAutomationConfig: async () => config } });
mock.module("./studio-db", { namedExports: { studioDb: { one: async () => {
  reads++;
  if (snapshot instanceof Error) throw snapshot;
  return snapshot;
} } } });
const tenant = { role: "ADMIN", userId: "user", app: "substo", locationId: "fixture" };
async function poll(location = "fixture") {
  const { GET } = await import("../../app/api/studio/automation/route");
  return GET(new Request(`https://substo.com${automationDashboardPath}?locationId=other`, {
    headers: location ? { "X-Studio-Tenant": location } : {},
  }), { params: Promise.resolve({}) });
}

test("a poll rechecks tenant, access and role before reads and fails closed on errors", async () => {
  assert.equal((await poll("")).status, 409);
  assert.equal((await poll("stale")).status, 409);
  active = null;
  assert.equal((await poll()).status, 403);
  active = "fixture";
  for (access of [null, { ...tenant, role: "UNKNOWN" }, { ...tenant, locationId: "other" }]) {
    assert.equal((await poll()).status, 403);
  }
  assert.equal(reads, 0);
  for (const app of ["estio", "substo"]) for (const role of ["ADMIN", "MEMBER"]) {
    access = { ...tenant, app, role };
    snapshot = { asOf: now, queued: 0, running: 0, expired: 0, jobs: [], macs: [] };
    const response = await poll();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control")!, /private, no-store/);
    assert.deepEqual((await response.json()).queue, { queued: 0, running: 0, expired: 0, jobs: [] });
  }
  for (snapshot of [null, new Error("secret")]) {
    const error = await poll();
    assert.equal(error.status, 503);
    assert.doesNotMatch(await error.text(), /secret/);
  }
});

test("poll projects bounded evidence, stale status, working hours, server retry floor and legacy holds", async () => {
  access = tenant;
  const read = async (automation: unknown, row = {}, capabilities = {}) => {
    snapshot = { asOf: now, queued: 1, running: 0, expired: 0, jobs: [job], macs: [
      { ...mac, ...row, report: { ...mac.report, ...capabilities, automation } },
    ] };
    const response = await poll();
    const data = await response.json();
    assert.doesNotMatch(JSON.stringify(data), /secret/);
    return { device: data.macs[0], task: data.queue.jobs[0] };
  };
  const restricted = { ...report, youtube: { ...report.youtube, comments: { reason: "verification", text: "secret" },
    recent: [{ event: "verification", at, bucket: "media", token: "secret" },
      { event: "verification_resumed", at: now - 200_000 }, { event: "verification_resumed", at: now + 5000 }],
  } };
  const held = await read(restricted);
  assert.equal(held.device.recent.length, 1);
  assert.equal(held.device.settings, "applied");
  assert.equal(held.task.reason, "verification");
  assert.equal(held.task.retryAt, null);
  assert.equal(held.task.bucket, "comments");
  const limited = await read({ ...report, youtube: { ...report.youtube,
    completion: { ...completion, token: "secret" },
    comments: { reason: "rate_limit", retryAt: now + 3_600_000 },
    recent: [{ at, event: "rate_limit", bucket: "comments", retryAt: now + 1_800_000 }],
  } });
  assert.equal(limited.device.platformRetryAt, now + 1_800_000);
  assert.equal(limited.device.delay.current.eligibleAt, at + 31_000);
  assert.equal(limited.task.retryAt, now + 3_600_000);
  const malformed = await read({ ...restricted, youtube: { ...restricted.youtube, completion: { ...completion, minIntervalSeconds: 700 } } });
  assert.equal(malformed.device.delay, null);
  assert.equal(malformed.task.reason, "verification");
  const sleeping = await read(restricted, { seen_at: iso(now - 90_000) });
  assert.equal(sleeping.device.online, false);
  assert.equal(sleeping.device.delay, null);
  assert.equal(sleeping.device.holds.comments, null);
  assert.equal(sleeping.task.reason, "offline");
  const hours = await read(report, {}, { processingBlocked: ["outside_working_hours"] });
  assert.equal(hours.device.workingHours.start, "20:00");
  assert.equal(hours.task.reason, "working_hours");
  assert.equal(hours.task.retryAt, null);
  assert.equal((await read(report, { paused: true })).task.reason, "paused");
  assert.equal((await read({ ...report, configVersion: null })).task.reason, "settings_pending");
  assert.equal((await read(null)).device.settings, "unavailable");
  const v1 = { protocol: 1, configVersion: 4, youtube: { media: null, comments: { reason: "hourly_limit", retryAt: now + 1 } } };
  const old = await read(v1);
  assert.equal(old.device.settings, "upgrade");
  assert.equal(old.task.retryAt, now + 5000);
  assert.equal(old.task.reason, "hourly_limit");
  v1.youtube.comments.retryAt = now;
  assert.equal((await read(v1)).task.reason, "server_retry");
});
