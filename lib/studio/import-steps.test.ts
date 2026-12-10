import test from "node:test";
import assert from "node:assert/strict";
import { buildImportSteps, formatSeconds, importHeadline, type ImportRun, type ImportStepsInput } from "./import-steps";

const T0 = Date.parse("2026-12-10T08:39:19Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const run = (over: Partial<ImportRun> = {}): ImportRun => ({ status: "queued", created_at: at(0), updated_at: at(0), completed_at: null, method: null, error_code: null, error_message: null, segment_count: 0,
  visual_status: "pending", visual_error: null, frame_count: 0, progress: null, ...over });
const input = (over: Partial<ImportStepsInput> = {}): ImportStepsInput => ({ now: T0 + 5000, run: run(), claimedAt: null, mac: { name: "Martin's Mac", online: true, lastSeenAt: at(3) }, waiting: null, busyWith: null, knowledge: null, ...over });
const byKey = (steps: ReturnType<typeof buildImportSteps>) => Object.fromEntries(steps.map(s => [s.key, s]));

test("a queued run names exactly what it waits for", () => {
  assert.match(buildImportSteps(input({ waiting: "mac_offline", mac: { name: "Studio Mac", online: false, lastSeenAt: at(-600) } }))[0].detail!, /Studio Mac is offline; last seen 10 min ago/);
  const busy = buildImportSteps(input({ waiting: "mac_busy", busyWith: "drawing a character sheet" }))[0];
  assert.equal(busy.label, "Waiting for your Mac to finish another job"); assert.match(busy.detail!, /busy drawing a character sheet; this starts next/);
  const off = buildImportSteps(input({ waiting: "processing_off" }))[0]; assert.equal(off.fix?.href, "/settings/computer?from=studio");
  assert.match(buildImportSteps(input())[0].detail!, /online and waiting for the import/);
  assert.equal(buildImportSteps(input({ mac: null }))[0].fix?.label, "Open Mac Setup");
});

test("a claimed run with no progress yet shows the first step starting, not a generic wait", () => {
  const steps = buildImportSteps(input({ run: run({ status: "running" }), claimedAt: at(1) }));
  assert.equal(steps[0].state, "done"); assert.equal(steps[0].seconds, 1);
  assert.deepEqual(steps.slice(1).map(s => s.state), ["running", "waiting", "waiting", "waiting", "waiting"]);
  assert.equal(importHeadline(steps), "Check the video on YouTube");
});

test("the running phase shows its tool, percent and live seconds; finished phases keep their time", () => {
  const steps = byKey(buildImportSteps(input({ now: T0 + 130_000, claimedAt: at(1), run: run({ status: "running", progress: { phase: "transcribe", percent: 31, detail: "Transcribing on your Mac", at: at(128), since: at(80),
    trail: [{ phase: "info", from: at(2), to: at(5) }, { phase: "download", from: at(5), to: at(80) }] } }) })));
  assert.equal(steps.info.state, "done"); assert.equal(steps.info.seconds, 3);
  assert.equal(steps.download.seconds, 75);
  assert.equal(steps.transcribe.state, "running"); assert.equal(steps.transcribe.seconds, 50); assert.equal(steps.transcribe.percent, 31);
  assert.match(steps.transcribe.tool!, /Parakeet TDT v3/);
  assert.equal(steps.save.state, "waiting");
});

test("a failure marks the exact step", () => {
  const steps = byKey(buildImportSteps(input({ claimedAt: at(1), run: run({ status: "failed", error_message: "YouTube is rate-limiting this Mac.", progress: { phase: "download", percent: null, detail: "", at: at(9), since: at(5), trail: [] } }) })));
  assert.equal(steps.info.state, "done"); assert.equal(steps.download.state, "failed"); assert.match(steps.download.detail!, /rate-limiting/); assert.equal(steps.transcribe.state, "waiting");
  assert.equal(importHeadline(Object.values(steps)), "Download source media: stopped");
});

test("captions fallback is named, and a finished run is all done with the slide result", () => {
  const done = buildImportSteps(input({ claimedAt: at(1), run: run({ status: "partial", method: "youtube-captions-fallback", visual_status: "failed", visual_error: "Slides were skipped: tesseract is needed.", segment_count: 10 }) }));
  const k = byKey(done);
  assert.equal(k.transcribe.label, "Use YouTube's captions"); assert.equal(k.transcribe.state, "done"); assert.equal(k.slides.state, "failed"); assert.match(k.slides.detail!, /tesseract/);
  assert.equal(buildImportSteps(input({ claimedAt: at(1), run: run({ status: "ready", visual_status: "ready", frame_count: 12 }) })).at(-1)!.detail, "12 slides saved");
});

test("Knowledge extraction follows the transcript and explains a missing AI connection", () => {
  const base = { claimedAt: at(1), run: run({ status: "ready", visual_status: "ready", frame_count: 2 }) };
  const job = (over: Record<string, unknown>) => ({ status: "queued", created_at: at(1), started_at: null, finished_at: null, error_code: null, error_message: null, attempts: 1, ...over }) as ImportStepsInput["knowledge"];
  assert.equal(byKey(buildImportSteps(input({ ...base, knowledge: job({ error_code: "knowledge_wait_transcript" }) }))).knowledge.state, "waiting");
  const blocked = byKey(buildImportSteps(input({ ...base, knowledge: job({ error_code: "knowledge_route_wait", error_message: "Waiting for an extraction connection in the Location order." }) }))).knowledge;
  assert.equal(blocked.state, "waiting"); assert.match(blocked.detail!, /Re-enter or connect one in Settings › AI/); assert.equal(blocked.fix?.href, "/settings/ai");
  assert.equal(byKey(buildImportSteps(input({ ...base, knowledge: job({ status: "running", started_at: at(30) }) }))).knowledge.state, "running");
  assert.equal(byKey(buildImportSteps(input({ claimedAt: at(1), run: run({ status: "running" }), knowledge: job({ status: "running", started_at: at(30) }) }))).knowledge.state, "waiting", "the wait for the transcript is not extraction");
  assert.equal(byKey(buildImportSteps(input({ ...base, knowledge: job({ status: "succeeded", started_at: at(30), finished_at: at(95) }) }))).knowledge.seconds, 65);
  assert.equal(byKey(buildImportSteps(input({ ...base, knowledge: job({ status: "failed", error_code: "knowledge_no_evidence" }) }))).knowledge.state, "failed");
});

test("time formatting", () => { assert.equal(formatSeconds(9), "9s"); assert.equal(formatSeconds(125), "2m 05s"); assert.equal(formatSeconds(null), ""); });

test("a slide-only rerun keeps the actual format and time after completion", () => {
  const steps = buildImportSteps(input({ run: run({
    status: "ready", pass: "slides", completed_at: at(40), visual_status: "ready", frame_count: 7,
    progress: { phase: "slides_save", percent: 0, detail: "Saving slides · yt-dlp, 1080p AV1", at: at(30), since: at(30),
      trail: [{ phase: "slides_scan", from: at(5), to: at(12) }, { phase: "slides_read", from: at(12), to: at(30) }] },
  }) }));
  assert.deepEqual(steps.map(step => step.key), ["claim", "slides"]);
  assert.match(steps[1].tool ?? "", /yt-dlp, 1080p AV1/);
  assert.equal(steps[1].seconds, 35);
  assert.equal(steps[1].detail, "7 slides saved");
});

test("an older run with only its final upload phase leaves the slide duration unknown", () => {
  const steps = byKey(buildImportSteps(input({ run: run({
    status: "ready", completed_at: at(40), visual_status: "ready", frame_count: 7,
    progress: { phase: "slides_save", percent: 0, detail: "Saving slides", at: at(30), since: at(30) },
  }) })));
  assert.equal(steps.slides.seconds, null);
  assert.equal(steps.slides.detail, "7 slides saved");
});
