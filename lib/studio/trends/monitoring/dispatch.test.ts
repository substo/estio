import assert from "node:assert/strict";
import test from "node:test";
import type { StudioDb } from "../../db";
import { CAPABILITY_REGISTER } from "../capability-register";
import { dispatchClaimCaps, dispatchTrendsMonitors, stoppedProviders, type ClaimedRun } from "./dispatch";
import { CONNECTION_IDS, CONNECTION_VERSION, FIXTURE_NOW, LOC_ESTIO_A, USER_OWNER, fixtureAuthority, makeMonitor } from "./test-support";

const run = (over: Partial<ClaimedRun> = {}, n = 1): ClaimedRun => {
  const consent = makeMonitor({ platform: over.platform ?? "youtube", scope: over.scope ?? "rival_public",
    accountType: over.account_type, externalAccountId: "" });
  return {
  location_id: LOC_ESTIO_A, monitor_id: `00000000-0000-4000-8000-00000000000${n}`, run_id: `10000000-0000-4000-8000-00000000000${n}`,
  job_id: `20000000-0000-4000-8000-00000000000${n}`, started_by: USER_OWNER, connection_id: CONNECTION_IDS.youtube, connection_version: CONNECTION_VERSION,
  mode: "observe", platform: "youtube", account_type: "youtube_channel", scope: "rival_public", app: "estio", fields: consent.fields, operations: consent.operations, evidence_ids: consent.evidenceIds, ...over,
  };
};
const RIVAL_YT = run({ connection_id: null, connection_version: null });

interface World { claimed?: ClaimedRun[]; failClaim?: boolean; failPurge?: boolean; failDenied?: boolean; skipped?: number; paused?: number }
function setup(w: World = {}) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const db = {
    async call(fn: string, args: Record<string, unknown> = {}) {
      calls.push({ fn, args });
      if (fn === "studio_trends_purge_expired") { if (w.failPurge) throw new Error("purge down"); return { observationsDeleted: 2 }; }
      if (fn === "studio_trends_claim_due_monitors") { if (w.failClaim) throw new Error("claim down"); return { claimed: w.claimed ?? [], skipped_budget: w.skipped ?? 0, paused: w.paused ?? 0 }; }
      if (fn === "studio_trends_dispatch_denied") { if (w.failDenied) throw new Error("denied down"); return { outcome: "denied" }; }
      if (fn === "studio_trends_youtube_subscriptions_due") return [];
      throw new Error(`unhandled ${fn}`);
    },
    async rows() { return []; },
    async one() { return null; },
  } as unknown as StudioDb;
  const fetches: string[] = [];
  const fetcher = (async (input: unknown) => { fetches.push(String(input)); throw new Error("no network in tests"); }) as unknown as typeof fetch;
  const denied = () => calls.filter(c => c.fn === "studio_trends_dispatch_denied").map(c => c.args);
  return { db, calls, fetches, fetcher, denied };
}
const base = { now: () => FIXTURE_NOW, env: {} as Record<string, string | undefined> };

test("every tick: retention sweep, then claim with the caps, then the dispatch check", async () => {
  const t = setup({ claimed: [RIVAL_YT] });
  const result = await dispatchTrendsMonitors(t.db, { ...base, authority: fixtureAuthority(), fetcher: t.fetcher });
  assert.deepEqual(t.calls.map(c => c.fn).slice(0, 2), ["studio_trends_purge_expired", "studio_trends_claim_due_monitors"]);
  const caps = t.calls[1].args.p_caps as Record<string, unknown>;
  assert.deepEqual(Object.keys(caps).sort(), ["appDaily", "callsPerRun", "connectionDaily", "locationDaily", "youtubeProjectDaily"]);
  assert.equal(caps.callsPerRun, 4);
  assert.deepEqual([result.claimed, result.allowed, result.denied, result.unconfirmed], [1, 1, 0, 0]);
  assert.equal(result.purge?.observationsDeleted, 2);
  assert.equal(t.denied().length, 0);
  assert.equal(t.fetches.length, 0, "dispatch makes no provider request");
});

test("a denied grant cancels the run and pauses the monitor with the deny reason", async () => {
  const t = setup({ claimed: [RIVAL_YT] });
  const result = await dispatchTrendsMonitors(t.db, { ...base, authority: fixtureAuthority({ role: null }), fetcher: t.fetcher });
  assert.deepEqual([result.denied, result.paused, result.unconfirmed], [1, 1, 0]);
  const [args] = t.denied();
  assert.deepEqual([args.p_run_id, args.p_location_id, args.p_pause], [RIVAL_YT.run_id, LOC_ESTIO_A, true]);
  assert.ok(typeof args.p_reason === "string" && args.p_reason.length > 0);
});

test("Trends switched off for the Location cancels the run and does not pause the monitor", async () => {
  const t = setup({ claimed: [RIVAL_YT] });
  const result = await dispatchTrendsMonitors(t.db, { ...base, authority: fixtureAuthority({ optIn: false }), fetcher: t.fetcher });
  assert.deepEqual([result.denied, result.paused], [1, 0]);
  assert.equal(t.denied()[0].p_pause, false);
});

test("an authority that throws is unconfirmed: no denial, no pause, the run stays for the worker", async () => {
  const t = setup({ claimed: [RIVAL_YT] });
  const authority = { authorize: async () => { throw new Error("load failed"); }, recheck: async () => { throw new Error("x"); }, authorizeManualLink: async () => { throw new Error("x"); } };
  const result = await dispatchTrendsMonitors(t.db, { ...base, authority, fetcher: t.fetcher });
  assert.deepEqual([result.unconfirmed, result.denied, result.paused], [1, 0, 0]);
  assert.equal(t.denied().length, 0);
});

test("a TikTok rival monitor can never run: paused with scope_not_permitted", async () => {
  const t = setup({ claimed: [run({ platform: "tiktok", account_type: "tiktok_user", scope: "rival_public", connection_id: CONNECTION_IDS.tiktok })] });
  const result = await dispatchTrendsMonitors(t.db, { ...base, authority: fixtureAuthority(), fetcher: t.fetcher });
  assert.deepEqual([result.denied, result.paused], [1, 1]);
  assert.deepEqual([t.denied()[0].p_reason, t.denied()[0].p_pause], ["scope_not_permitted", true]);
});

test("a failing dispatch_denied call is counted unconfirmed and the next run is still checked", async () => {
  const t = setup({ claimed: [RIVAL_YT, run({}, 2)], failDenied: true });
  const result = await dispatchTrendsMonitors(t.db, { ...base, authority: fixtureAuthority({ role: null }), fetcher: t.fetcher });
  assert.equal(result.unconfirmed, 2);
  assert.equal(t.denied().length, 2);
});

test("a failing retention sweep does not stop the claim; a failing claim does not stop the retention sweep", async () => {
  const a = setup({ failPurge: true, claimed: [RIVAL_YT] });
  const ra = await dispatchTrendsMonitors(a.db, { ...base, authority: fixtureAuthority(), fetcher: a.fetcher });
  assert.deepEqual([ra.claimed, ra.allowed, ra.unconfirmed, ra.purge], [1, 1, 1, null]);
  const b = setup({ failClaim: true });
  const rb = await dispatchTrendsMonitors(b.db, { ...base, authority: fixtureAuthority(), fetcher: b.fetcher });
  assert.deepEqual([rb.claimed, rb.unconfirmed, rb.purge?.observationsDeleted], [0, 1, 2]);
  assert.ok(b.calls.some(c => c.fn === "studio_trends_youtube_subscriptions_due"), "WebSub upkeep still runs");
});

test("the retention sweep runs with Trends disabled and with a paused or empty monitor list", async () => {
  const t = setup({});
  await dispatchTrendsMonitors(t.db, { ...base, authority: fixtureAuthority({ optIn: false }), fetcher: t.fetcher });
  assert.equal(t.calls[0].fn, "studio_trends_purge_expired");
});

test("the deadline bounds the tick: runs not yet checked are counted, not denied", async () => {
  const t = setup({ claimed: [RIVAL_YT, run({}, 2)] });
  const result = await dispatchTrendsMonitors(t.db, { ...base, authority: fixtureAuthority(), fetcher: t.fetcher, deadlineMs: -1 });
  assert.equal(t.calls.length, 0, "an expired deadline starts nothing");
  const mid = setup({ claimed: [RIVAL_YT, run({}, 2)] });
  let n = 0;
  const authority = { ...fixtureAuthority(), authorize: async (req: Parameters<ReturnType<typeof fixtureAuthority>["authorize"]>[0]) => { n += 1; await new Promise(r => setTimeout(r, 30)); return fixtureAuthority().authorize(req); } };
  const bounded = await dispatchTrendsMonitors(mid.db, { ...base, authority, fetcher: mid.fetcher, deadlineMs: 20 });
  assert.equal(bounded.claimed, 2);
  assert.equal(bounded.allowed + bounded.unchecked, 2);
  assert.ok(bounded.unchecked >= 1 && n >= 1);
  assert.equal(result.claimed, 0);
});

test("STUDIO_TRENDS_STOPPED_PROVIDERS leaves a provider out of the caps (SQL reads a missing cap as zero)", () => {
  assert.deepEqual(stoppedProviders({ STUDIO_TRENDS_STOPPED_PROVIDERS: " Meta, tiktok ,nonsense,meta" }), ["meta", "tiktok"]);
  const caps = dispatchClaimCaps({ STUDIO_TRENDS_STOPPED_PROVIDERS: "meta" });
  assert.ok(!("meta" in caps.locationDaily) && !("meta" in caps.appDaily));
  assert.ok("google" in caps.locationDaily && "tiktok" in caps.appDaily);
  assert.deepEqual(Object.keys(dispatchClaimCaps({}).locationDaily).sort(), ["google", "meta", "tiktok"]);
});

test("production register: every claimed monitor is paused for an unverified or not permitted capability, with no provider call", async () => {
  const specs: ClaimedRun[] = [
    run({ connection_id: null, connection_version: null }, 1),
    run({ scope: "own_account" }, 2),
    run({ platform: "instagram", account_type: "instagram_professional", scope: "rival_public", connection_id: CONNECTION_IDS.instagram }, 3),
    run({ platform: "instagram", account_type: "instagram_professional", scope: "own_account", connection_id: CONNECTION_IDS.instagram }, 4),
    run({ platform: "facebook", account_type: "facebook_page", scope: "rival_public", connection_id: CONNECTION_IDS.facebook }, 5),
    run({ platform: "facebook", account_type: "facebook_page", scope: "own_account", connection_id: CONNECTION_IDS.facebook }, 6),
    run({ platform: "tiktok", account_type: "tiktok_user", scope: "own_account", connection_id: CONNECTION_IDS.tiktok }, 7),
  ];
  const t = setup({ claimed: specs });
  const result = await dispatchTrendsMonitors(t.db, { ...base, authority: fixtureAuthority({ register: CAPABILITY_REGISTER }), fetcher: t.fetcher });
  assert.deepEqual([result.claimed, result.allowed, result.denied, result.paused, result.unconfirmed], [7, 0, 7, 7, 0]);
  for (const args of t.denied()) {
    assert.equal(args.p_pause, true);
    assert.ok(["capability_unverified", "monitor_not_permitted"].includes(String(args.p_reason)), String(args.p_reason));
  }
  assert.equal(t.fetches.length, 0);
});
