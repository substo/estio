import assert from "node:assert/strict";
import test from "node:test";
import {
  ADAPTER_CALL_COST, DEFAULT_CONNECTION_DAILY_CAP, DEFAULT_LOCATION_DAILY_CAPS, INSIGHTS_MEDIA_PER_RUN, MAX_CALLS_PER_RUN, DEFAULT_YOUTUBE_PROJECT_DAILY_CAP, minimumDailyCallBudget, OBSERVE_BATCH_SIZE,
  budgetProviderOf, buildClaimCaps, DEFAULT_APP_DAILY_CAPS, dueSelectionFor, estimateDailyCalls, estimateRunCalls,
} from "./budget";

test("providers match the SQL provider keys", () => {
  assert.equal(budgetProviderOf("youtube"), "google");
  assert.equal(budgetProviderOf("instagram"), "meta");
  assert.equal(budgetProviderOf("facebook"), "meta");
  assert.equal(budgetProviderOf("tiktok"), "tiktok");
});

test("the default claim caps are the exact JSON claim_due_monitors reads", () => {
  const caps = buildClaimCaps();
  assert.deepEqual(caps, { callsPerRun: MAX_CALLS_PER_RUN, connectionDaily: DEFAULT_CONNECTION_DAILY_CAP, locationDaily: { ...DEFAULT_LOCATION_DAILY_CAPS }, appDaily: { ...DEFAULT_APP_DAILY_CAPS }, youtubeProjectDaily: DEFAULT_YOUTUBE_PROJECT_DAILY_CAP });
  assert.deepEqual(Object.keys(caps).sort(), ["appDaily", "callsPerRun", "connectionDaily", "locationDaily", "youtubeProjectDaily"]);
  assert.deepEqual(JSON.parse(JSON.stringify(caps)), caps, "plain JSON");
  assert.ok(caps.callsPerRun >= 1 && caps.callsPerRun <= 50, "SQL range 1..50");
  assert.equal(MAX_CALLS_PER_RUN, 4);
});

test("one connector can be stopped: its provider key is left out, which SQL reads as a zero cap", () => {
  const caps = buildClaimCaps({ locationDaily: { meta: false } });
  assert.deepEqual(Object.keys(caps.locationDaily).sort(), ["google", "tiktok"]);
  assert.equal(buildClaimCaps({ locationDaily: { tiktok: 10 } }).locationDaily.tiktok, 10);
});

test("values SQL would refuse are refused here", () => {
  for (const callsPerRun of [0, 51, 1.5, NaN]) assert.throws(() => buildClaimCaps({ callsPerRun }), RangeError);
  assert.throws(() => buildClaimCaps({ connectionDaily: -1 }), RangeError);
  assert.throws(() => buildClaimCaps({ connectionDaily: 1.5 }), RangeError);
  assert.throws(() => buildClaimCaps({ locationDaily: { google: -3 } }), RangeError);
  assert.equal(buildClaimCaps({ connectionDaily: 0 }).connectionDaily, 0, "an explicit zero is a legitimate stop");
});

test("per-adapter run cost is the worst case of the adapter's own call plan", () => {
  assert.equal(estimateRunCalls("instagram", "own_account", "discover"), 1);
  assert.equal(estimateRunCalls("instagram", "own_account", "discover", { withInsights: true }), 1 + INSIGHTS_MEDIA_PER_RUN);
  assert.equal(estimateRunCalls("instagram", "rival_public", "discover", { withInsights: true }), 1, "insights never apply to a rival");
  assert.equal(estimateRunCalls("facebook", "own_account", "discover"), 2);
  assert.equal(estimateRunCalls("tiktok", "own_account", "observe"), 1);
  assert.equal(estimateRunCalls("tiktok", "rival_public", "discover"), 0, "refused before any call");
  assert.equal(estimateRunCalls("youtube", "own_account", "discover"), 3);
  assert.equal(estimateRunCalls("youtube", "rival_public", "discover"), 3);
  assert.equal(estimateRunCalls("youtube", "rival_public", "observe"), 1);
  for (const byScope of Object.values(ADAPTER_CALL_COST)) for (const cost of Object.values(byScope)) {
    assert.ok(cost.discover <= MAX_CALLS_PER_RUN && cost.observe <= MAX_CALLS_PER_RUN);
  }
});

test("daily estimate: discover runs at the cadence plus observe runs", () => {
  assert.equal(estimateDailyCalls("instagram", "rival_public", 60, { observeRunsPerDay: 8 }), 24 + 8);
  assert.equal(estimateDailyCalls("youtube", "rival_public", 1440, { observeRunsPerDay: 0 }), 3);
  assert.equal(estimateDailyCalls("youtube", "rival_public", 5, { observeRunsPerDay: 0 }), 24 * 3, "cadence below the 60 minute floor is raised");
});

test("observe batches per platform (ids per call)", () => {
  assert.equal(OBSERVE_BATCH_SIZE.youtube, 50);
  assert.equal(OBSERVE_BATCH_SIZE.tiktok, 20);
  assert.deepEqual(dueSelectionFor("tiktok"), { batchSize: 20, maxCalls: 1 });
});

test("app-wide caps: defaults sit above the Location caps, a provider can be stopped, bad values are refused", () => {
  for (const provider of ["google", "meta", "tiktok"] as const) assert.ok(DEFAULT_APP_DAILY_CAPS[provider] > DEFAULT_LOCATION_DAILY_CAPS[provider], provider);
  assert.ok(DEFAULT_APP_DAILY_CAPS.google < 10_000, "below the shared YouTube project quota");
  assert.deepEqual(Object.keys(buildClaimCaps({ appDaily: { google: false } }).appDaily).sort(), ["meta", "tiktok"]);
  assert.equal(buildClaimCaps({ appDaily: { meta: 7 } }).appDaily.meta, 7);
  assert.throws(() => buildClaimCaps({ appDaily: { tiktok: -1 } }), RangeError);
});

test("daily minimums cover discovery and leave optional Insights out", () => {
  assert.equal(minimumDailyCallBudget("youtube", "rival_public"), 3);
  assert.equal(minimumDailyCallBudget("facebook", "own_account"), 2);
  assert.equal(minimumDailyCallBudget("instagram", "own_account"), 1);
  assert.equal(minimumDailyCallBudget("tiktok", "own_account"), 1);
  assert.equal(buildClaimCaps({ youtubeProjectDaily: 123 }).youtubeProjectDaily, 123);
  assert.throws(() => buildClaimCaps({ youtubeProjectDaily: -1 }), RangeError);
});
