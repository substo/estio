import assert from "node:assert/strict";
import { test } from "node:test";
import { describeMac, type MacStatusInput } from "./mac-status";

const now = Date.parse("2026-12-17T10:00:00Z");
const kinds = ["studio.video_assemble", "studio.text_run"];
const base: MacStatusInput = {
  seen_at: new Date(now - 80_000).toISOString(), processing_enabled: true, paused: false, allowed_kinds: kinds,
  setup_applied: true, text_enabled: true,
  report: { handlers: kinds, videoAssembly: { ready: true, missing: [] },
    claude: { ready: true, authenticated: true, loginMethod: "claudeai" }, capacity: { claude: true } },
};
const describe = (overrides: Partial<MacStatusInput>) => describeMac({ ...base, ...overrides }, now);
const report = (fields: MacStatusInput["report"]) => describe({ report: { ...base.report, ...fields } });

test("Mac readiness names video only and distinguishes the applied Text work switch from task availability", () => {
  assert.equal(describe({}).label, "Mac video ready");
  assert.match(describe({}).text, /Each task checks provider availability/);
  assert.match(describe({ text_enabled: false }).text, /off/);
  assert.equal(describe({ text_enabled: false }).tone, "ok");
  assert.match(describe({ setup_applied: false }).text, /unconfirmed/);
  assert.match(describe({ text_enabled: null }).text, /unconfirmed/);
  assert.match(report({ handlers: ["studio.video_assemble"] }).text, /permissions/);
  assert.match(report({ videoAssembly: { ready: false } }).text, /on in Setup/);
  assert.equal(describeMac(null).label, "No Mac paired");
});

test("Mac status expires with its heartbeat and respects current processing gates", () => {
  assert.equal(describe({}).validForMs, 10_000);
  assert.equal(describeMac(base, now + 10_000).label, "Mac offline");
  for (const seen_at of [null, "invalid", new Date(now + 1000).toISOString()]) assert.equal(describe({ seen_at }).label, "Mac offline");
  assert.equal(report({ draining: true }).label, "Mac offline");
  assert.equal(describe({ paused: true }).label, "Mac paused");
  assert.equal(describe({ processing_enabled: false }).label, "Mac processing off");
  assert.match(report({ processingBlocked: ["low_disk_space"] }).detail, /Free disk space/);
  assert.match(report({ processingBlocked: ["outside_working_hours"] }).detail, /hours/);
});

test("Mac video requires permission, handler, tools and an eligible subscription", () => {
  assert.equal(describe({ allowed_kinds: [] }).label, "Mac video disabled");
  for (const fields of [
    { handlers: [] }, { videoAssembly: undefined }, { videoAssembly: { ready: false, missing: [] } },
    { videoAssembly: { ready: true, missing: ["ffprobe"] } }, { videoAssembly: { ready: "true" } },
    { claude: { ...base.report.claude, loginMethod: "api_key" } }, { capacity: { claude: false } },
    { nativeSubscriptionVersion: 1, nativeRetryAt: { claude: now + 1000 } },
  ]) assert.notEqual(report(fields).tone, "ok");
  const toolError = report({ videoAssembly: { ready: false, missing: ["private name", "ffprobe", "<script>", "Claude sign-in", "substo"] } });
  assert.match(toolError.detail, /substo, ffprobe, Claude sign-in/);
  assert.doesNotMatch(JSON.stringify(toolError), /private name|script/);
});
