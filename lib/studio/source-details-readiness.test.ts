import assert from "node:assert/strict";
import test from "node:test";
import { companionResourceVersion } from "./companion/capacity";
import { sourceDetailsMacWait, type SourceDetailsMac } from "./source-details-readiness";

const now = Date.parse("2026-12-18T13:00:00Z");
const ready: SourceDetailsMac = {
  seenAt: new Date(now - 1000).toISOString(),
  processingEnabled: true,
  paused: false,
  allowedKinds: ["studio.source_details"],
  report: { handlers: ["studio.source_details"], sourceDetailsReady: true, sourceCommentsVersion: 1 },
};

test("a queued fetch explains when the assigned Mac is offline or draining", () => {
  assert.match(sourceDetailsMacWait(null, "comments", now) ?? "", /offline/);
  assert.match(sourceDetailsMacWait({ ...ready, seenAt: new Date(now - 90_000).toISOString() }, "comments", now) ?? "", /offline/);
  assert.match(sourceDetailsMacWait({ ...ready, report: { ...ready.report, draining: true } }, "comments", now) ?? "", /offline/);
});

test("a queued fetch distinguishes a ready Mac from a local processing hold", () => {
  assert.equal(sourceDetailsMacWait(ready, "comments", now), null);
  assert.match(sourceDetailsMacWait({ ...ready, paused: true }, "comments", now) ?? "", /paused/);
  assert.match(sourceDetailsMacWait({ ...ready, report: { ...ready.report, knowledgeResourceVersion: companionResourceVersion,
    knowledgeBackgroundWait: "memory_pressure" } }, "comments", now) ?? "", /Waiting for memory/);
  assert.match(sourceDetailsMacWait({ ...ready, report: { ...ready.report, sourceCommentsVersion: undefined } }, "comments", now) ?? "", /update/);
});

test("a newly upgraded Mac explains why it cannot claim before policy arrives", () => {
  const automation = {
    protocol: 2, configVersion: null,
    youtube: { comments: null, background: null, media: null, running: null, recent: [] },
  };
  assert.match(sourceDetailsMacWait({ ...ready, report: { ...ready.report, automation } }, "comments", now) ?? "", /receive its automation settings/);
  assert.equal(sourceDetailsMacWait({ ...ready, report: { ...ready.report, automation: { ...automation, configVersion: 0 } } }, "comments", now), null);
});

test("queued fetches show current automation holds for the matching bucket", async () => {
  const { sourceDetailsAutomationHold } = await import("./source-details-readiness");
  const mac = { ...ready, report: { ...ready.report, automation: {
    protocol: 1, configVersion: 0, youtube: { comments: { reason: "hourly_limit", retryAt: now + 30_000 }, media: null },
  } } };
  assert.deepEqual(sourceDetailsAutomationHold(mac, "comments", now), { reason: "hourly_limit", retryAt: now + 30_000 });
  assert.equal(sourceDetailsAutomationHold(mac, "details", now), null);
  assert.equal(sourceDetailsAutomationHold(mac, "comments", now + 30_000), null);
});
