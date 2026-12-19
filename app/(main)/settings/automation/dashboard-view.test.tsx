import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  explainAutomationDelay, type AutomationDashboardMac, type AutomationJob,
} from "@/lib/studio/automation-dashboard";
import { defaultAutomationSettings } from "@/lib/studio/automation-policy";
import { AutomationQueue, SettingsVersionNotice } from "./automation-queue";
import { MacDelayEvidence } from "./mac-delay";
import type { LiveAutomation } from "./use-automation-dashboard";

const now = Date.UTC(2026, 11, 19, 12);
const config = { version: 4, value: defaultAutomationSettings };
const workload = { rows: 125, operations: 10, requests: 2, durationMs: 2000 };
const completion = {
  bucket: "comments" as const, workload, at: now - 12_500,
  configVersion: 3, minIntervalSeconds: 2, maxIntervalSeconds: 22,
};
const youtube = { completion, comments: null, background: null, media: null, running: null, recent: [] };
const device: AutomationDashboardMac = {
  id: "mac", name: "Study Mac", online: true, settings: "applied", configVersion: 4, seenAt: now,
  paused: false, processingEnabled: true, processingBlock: null, outsideWorkingHours: false, workingHours: null,
  setupApplied: true, protocol: 2, running: null, platformRetryAt: null, recent: [],
  holds: { comments: null, background: null, media: null }, delay: explainAutomationDelay(youtube, config, 4, true, now),
};
const job: AutomationJob = {
  id: "first", macId: device.id, type: "comments", bucket: "comments",
  href: "/studio/library/00000000-0000-4000-8000-000000000003",
  status: "queued", createdAt: now, runAfter: now + 5123, retryAt: now + 5123,
  reason: "minimum_spacing", hold: { reason: "minimum_spacing", retryAt: now + 3000 },
};
function live(jobs: AutomationJob[]): LiveAutomation {
  return {
    snapshot: { asOf: now, config, macs: [device], moreMacs: false, queue: { queued: jobs.length, running: 0, expired: 0, jobs } },
    formConfig: config, status: "live", stale: false, refreshing: false, now,
    settingsChanged: false, awaitingSave: false, refresh: async () => {}, onSaved: () => {},
  };
}
const render = (state: LiveAutomation | null) => renderToStaticMarkup(<AutomationQueue live={state} />);

test("queue uses independent totals, the server floor, local source links and manual bucket", () => {
  const state = live([job, { ...job, id: "other", macId: null, href: "//other.invalid", reason: "mac_unavailable", retryAt: null }]);
  Object.assign(state.snapshot.queue, { queued: 31, running: 2, expired: 4 });
  const html = render(state);
  assert.match(html, /2 running · 31 queued/);
  assert.match(html, /2 of 33/);
  assert.match(html, /4 expired leases/);
  assert.match(html, /Study Mac.*Manual comments/);
  assert.match(html, /configured time between jobs/);
  assert.match(html, /2026-12-19T12:00:05.123Z/);
  assert.match(html, /6 s left/);
  assert.match(html, /assigned Mac is unavailable/);
  assert.ok(html.includes(`href="${job.href}"`));
  assert.doesNotMatch(html, /other.invalid|12:00:03/);
});

test("no idle panel, no countdown for an untimed hold, no stale live estimates or links after denial", () => {
  assert.equal(render(live([])), "");
  const verification = render(live([{ ...job, reason: "verification", hold: { reason: "verification" }, retryAt: null }]));
  assert.match(verification, /asked for verification/);
  assert.doesNotMatch(verification, /Earliest retry|left/);
  const stale = render({ ...live([job]), stale: true, status: "stale" });
  assert.match(stale, /Last known/);
  assert.match(stale, /Retry/);
  assert.doesNotMatch(stale, /s left/);
  assert.match(render({ ...live([]), stale: true, status: "offline" }), /offline/);
  assert.doesNotMatch(render(null), /Study Mac|library|queued/);
  assert.match(renderToStaticMarkup(<SettingsVersionNotice live={{ ...live([]), settingsChanged: true }} />), /Copy any edits/);
});

test("history, tied inputs and credited reading time stay distinct from current eligibility", () => {
  const html = renderToStaticMarkup(<MacDelayEvidence device={device} now={now} stale={false} />);
  assert.match(html, /50%.*rows and operations/);
  assert.match(html, /125 \/ 250/);
  assert.match(html, /12 s.*settings v3/);
  assert.match(html, /31 s.*settings v4/);
  assert.match(html, /18.5 s left/);
  assert.match(html, /12.5 s of 31 s credited/);
  const stale = renderToStaticMarkup(<MacDelayEvidence device={device} now={now} stale />);
  assert.doesNotMatch(stale, /s left|credited|settings v4/);
});

test("legacy, unknown and zero measurements never imply a historical interval or an invented dominant input", () => {
  const recent = [{ ...completion, event: "completed" as const }];
  const delay = explainAutomationDelay({ ...youtube, completion: undefined, recent }, config, 4, true, now);
  const evidence = (delay: AutomationDashboardMac["delay"]) =>
    renderToStaticMarkup(<MacDelayEvidence device={{ ...device, recent, delay }} now={now} stale={false} />);
  assert.match(evidence(null), /No reliable workload/);
  assert.match(evidence(delay), /did not report the limits/);
  assert.match(evidence(delay), /does not confirm the interval/);
  assert.doesNotMatch(evidence(delay), /credited|settings v/);
  const zero = { rows: 0, requests: 0, operations: 0, durationMs: 0 };
  assert.match(evidence(explainAutomationDelay({ ...youtube, completion: { ...completion, workload: zero } }, config, 4, true, now)), /minimum interval applies/);
});
