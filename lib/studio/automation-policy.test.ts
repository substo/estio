import assert from "node:assert/strict";
import test from "node:test";
import {
  automationConfigSchema, automationHistoryLimit, automationReportSchema, defaultAutomationSettings,
  sourceDetailsAutomationBucket, legacyAutomationConfig, reportedAutomationHold, videoAutomationBucket, youtubePacingPolicy,
} from "./automation-policy";
import { readDeviceCommand, safeDeviceCapabilities } from "./devices-policy";

test("legacy null uses the new defaults while saved explicit caps and spacing survive", () => {
  const old = { version: 10, value: { youtube: { commentsPerHour: 2, mediaPerHour: 3, spacingSeconds: 80 } } };
  const upgraded = automationConfigSchema.parse(old);
  assert.deepEqual(upgraded.value.defaults, defaultAutomationSettings.defaults);
  assert.deepEqual(youtubePacingPolicy(upgraded.value), {
    commentsPerHour: 2, backgroundPerHour: 3, mediaPerHour: 3, minIntervalSeconds: 80, maxIntervalSeconds: 80, legacySharedMediaPerHour: 3,
  });
  assert.deepEqual(legacyAutomationConfig(upgraded), old);
  assert.deepEqual(automationConfigSchema.parse({ version: 1, value: { youtube: null } }).value, defaultAutomationSettings);
  assert.deepEqual(legacyAutomationConfig({ version: 0, value: defaultAutomationSettings }).value, {
    youtube: { commentsPerHour: 2, mediaPerHour: 2, spacingSeconds: 60 },
  });
});

test("the claim protocol preserves v1 and v2 flags, with no client-supplied bucket or custom status", () => {
  const base = { workerId: "mac", limit: 1, leaseSeconds: 120, sourceDetailsReady: true };
  for (const operation of ["claim", "claim_scheduled"] as const) {
    const body = { ...base, resourceMode: "normal" };
    assert.equal(readDeviceCommand(operation, body).backgroundAutomationReady, undefined);
    const v2 = readDeviceCommand(operation, { ...body, backgroundAutomationReady: false, videoMediaReady: true, automationBucket: "comments" });
    assert.equal(v2.backgroundAutomationReady, false);
    assert.equal(v2.videoMediaReady, true);
    assert.equal(v2.automationBucket, undefined);
  }
  assert.equal(sourceDetailsAutomationBucket({ mode: "comments" }, "other-path"), "media");
  assert.equal(sourceDetailsAutomationBucket({ mode: "details", automationBucket: "comments" }, null), "media");
  assert.equal(sourceDetailsAutomationBucket({ mode: "comments", automationBucket: "comments" }, null), "comments");
  assert.equal(sourceDetailsAutomationBucket({ mode: "comments", recordId: "record" }, "source-details:record:old-request"), "comments");
  assert.equal(sourceDetailsAutomationBucket({ mode: "details", automationBucket: "background" }), "background");
  assert.equal(videoAutomationBucket("paste", false), "background");
  assert.equal(videoAutomationBucket("watch", true), "background");
  assert.equal(videoAutomationBucket("suggestion", false), "media");
});

test("the heartbeat retains only bounded structured events and decodes old Mac holds", () => {
  const hold = { reason: "rate_limit", retryAt: 60_000 };
  const v1 = { protocol: 1, configVersion: 1, youtube: { comments: null, media: hold } };
  assert.deepEqual(reportedAutomationHold(v1, "background", 10_000), hold);
  assert.equal(reportedAutomationHold(v1, "background", 60_000), null);
  const recent = [{ event: "verification", at: 1000, bucket: "background", url: "private-url" }];
  const v2 = { protocol: 2, configVersion: 1,
    youtube: { comments: null, media: null, background: hold, running: null, recent, stderr: "private-output" } };
  const report = safeDeviceCapabilities({ automation: v2 }).automation;
  assert.deepEqual(report, { ...v2, youtube: { comments: null, media: null, background: hold, running: null,
    recent: [{ event: "verification", at: 1000, bucket: "background" }] } });
  assert.equal(automationReportSchema.safeParse({ ...v2,
    youtube: { ...v2.youtube, recent: Array(automationHistoryLimit + 1).fill(recent[0]) } }).success, false);
});
