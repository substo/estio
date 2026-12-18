import assert from "node:assert/strict";
import test from "node:test";
import { CAPABILITY_REGISTER } from "../capability-register";
import type { CapabilityEvidence } from "../contract";
import { authorizeBrowserRead, createBrowserReadHandler, type BrowserReadContext, type BrowserReadRequest } from "./browser-read";
import { deviceSwitches } from "./switches";

const ON = { STUDIO_TRENDS_DEVICES_ENABLED: "1", STUDIO_TRENDS_DEVICES_LOCATION_IDS: "loc_a", STUDIO_TRENDS_DEVICES_LOCAL_BROWSER_READ_ENABLED: "1" };
const request: BrowserReadRequest = { operation: "local_browser_read", platform: "youtube", registerOperation: "post.read_public_metadata", scope: "rival_public", fields: ["title"] };
const context = (over: Partial<BrowserReadContext> = {}): BrowserReadContext => ({ switches: deviceSwitches("loc_a", ON), grantPlatforms: ["youtube"], ...over });

// A synthetic, verified entry for a route the register does not allow today. Used only to prove the gate is the register and nothing else.
const synthetic: CapabilityEvidence = {
  id: "synthetic.youtube.local_browser", apps: ["estio", "substo"], platform: "youtube", accountType: "youtube_channel", operation: "post.read_public_metadata",
  scope: "rival_public", routes: ["local_browser"], provenance: "on_demand_api", status: "verified", connection: "not_required",
  requiredGrant: { permissions: [], productAccess: [], appReview: false }, allowedFields: ["title"], retention: { maxDays: 1, basis: "test", refreshRenewsOldData: false },
  terms: [], reviewExpiresOn: "2099-01-01",
};

test("today the register has no local_browser entry, so every read is not_permitted", () => {
  assert.equal(CAPABILITY_REGISTER.some(entry => entry.routes.includes("local_browser")), false);
  for (const platform of ["instagram", "tiktok", "facebook", "youtube"] as const) {
    const decision = authorizeBrowserRead({ ...request, platform }, context({ grantPlatforms: [platform] }));
    assert.deepEqual(decision, { ok: false, reason: "not_permitted", why: "route_not_enabled" });
  }
});

test("each rule refuses on its own", () => {
  const open = context({ enabledRoutes: ["manual", "local_browser"], register: [synthetic] });
  assert.equal(authorizeBrowserRead(request, open).ok, true, "the synthetic entry passes every rule");
  const why = (r: BrowserReadRequest, c: BrowserReadContext) => { const d = authorizeBrowserRead(r, c); return d.ok ? "ok" : d.why; };
  assert.equal(why({ ...request, operation: "local_browser_share" }, open), "wrong_operation");
  assert.equal(why({ ...request, operation: "cloud_browser" }, open), "wrong_operation");
  assert.equal(why(request, { ...open, switches: deviceSwitches("loc_a", { ...ON, STUDIO_TRENDS_DEVICES_LOCAL_BROWSER_READ_ENABLED: "0" }) }), "operation_off");
  assert.equal(why(request, { ...open, switches: deviceSwitches("loc_other", ON) }), "operation_off", "a Location outside the allowlist");
  assert.equal(why(request, { ...open, grantPlatforms: ["tiktok"] }), "platform_not_granted");
  assert.equal(why(request, { ...open, enabledRoutes: ["manual"] }), "route_not_enabled");
  assert.equal(why({ ...request, fields: [] }, open), "no_fields");
  assert.equal(why({ ...request, fields: ["title", "viewCount"] }, open), "field_not_allowed", "one extra field refuses all");
  assert.equal(why({ ...request, platform: "tiktok" }, { ...open, grantPlatforms: ["tiktok"] }), "no_register_entry");
  assert.equal(why(request, { ...open, register: [{ ...synthetic, status: "documented_unverified" }] }), "not_verified");
});

test("the handler never calls a reader unless the gate allows and a reader exists", async () => {
  let calls = 0;
  const reader = { platform: "youtube" as const, read: async () => { calls++; return { title: "x" }; } };
  const signal = new AbortController().signal;
  const closed = createBrowserReadHandler({ context: () => context(), readers: [reader] });
  assert.deepEqual(await closed.read(request, signal), { ok: false, reason: "not_permitted", why: "route_not_enabled" });
  const noReader = createBrowserReadHandler({ context: () => context({ enabledRoutes: ["local_browser"], register: [synthetic] }) });
  assert.deepEqual(await noReader.read(request, signal), { ok: false, reason: "not_permitted", why: "no_reader" });
  assert.equal(calls, 0);
  const open = createBrowserReadHandler({ context: () => context({ enabledRoutes: ["local_browser"], register: [synthetic] }), readers: [reader] });
  assert.deepEqual(await open.read(request, signal), { ok: true, value: { title: "x" } });
  assert.equal(calls, 1);
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(open.read(request, aborted.signal));
  assert.equal(calls, 1, "an aborted request does not start the reader");
});
