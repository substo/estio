import assert from "node:assert/strict";
import test from "node:test";
import { CAPABILITY_REGISTER, REGISTER_REVIEWED_ON, findEvidence, registerSummary } from "./capability-register";
import { PLATFORM_ACCOUNT_TYPES, TRENDS_PLATFORMS } from "./contract";

test("review date is recorded", () => assert.equal(REGISTER_REVIEWED_ON, "2026-12-18"));

test("no entry that is not a manual link is verified", () => {
  for (const e of CAPABILITY_REGISTER) {
    if (e.operation !== "link.manual_submit") assert.notEqual(e.status, "verified", e.id);
  }
});

test("manual link entries are verified, need no connection and hold no provider data", () => {
  const manual = CAPABILITY_REGISTER.filter(e => e.operation === "link.manual_submit");
  assert.equal(manual.length, 12);
  for (const e of manual) {
    assert.equal(e.status, "verified");
    assert.equal(e.connection, "not_required");
    assert.deepEqual(e.routes, ["manual"]);
    assert.equal(e.provenance, "manual_link");
    assert.equal(e.retention.maxDays, null);
    assert.deepEqual(e.requiredGrant.permissions, []);
    assert.deepEqual(e.allowedFields, ["url", "platform", "externalId", "format"]);
  }
});

test("ids are unique and keyed by platform, account type, scope, operation and route", () => {
  const ids = CAPABILITY_REGISTER.map(e => e.id);
  assert.equal(new Set(ids).size, ids.length);
  const keys = CAPABILITY_REGISTER.map(e => `${e.platform}|${e.accountType}|${e.scope}|${e.operation}|${e.routes.join(",")}`);
  assert.equal(new Set(keys).size, keys.length);
});

test("every account type belongs to its platform", () => {
  for (const e of CAPABILITY_REGISTER) assert.ok(PLATFORM_ACCOUNT_TYPES[e.platform].includes(e.accountType), e.id);
});

test("every blocked entry has a reason and no fields", () => {
  const blocked = CAPABILITY_REGISTER.filter(e => e.status === "blocked");
  assert.ok(blocked.length > 20);
  for (const e of blocked) {
    assert.ok(e.blockedReason && e.blockedReason.length > 10, e.id);
    assert.deepEqual(e.allowedFields, [], e.id);
  }
});

test("rival media access and processing are blocked for all four platforms", () => {
  for (const platform of TRENDS_PLATFORMS) {
    for (const operation of ["media.access", "processing.run"] as const) {
      const hits = CAPABILITY_REGISTER.filter(e => e.platform === platform && e.scope === "rival_public" && e.operation === operation);
      assert.ok(hits.length >= 1, `${platform} ${operation}`);
      for (const e of hits) assert.equal(e.status, "blocked");
    }
  }
});

test("YouTube retention never exceeds 30 days", () => {
  for (const e of CAPABILITY_REGISTER.filter(x => x.platform === "youtube")) {
    assert.ok(e.retention.maxDays === null || e.retention.maxDays <= 30, e.id);
  }
});

test("every entry cites at least one terms URL and a future review date", () => {
  for (const e of CAPABILITY_REGISTER) {
    assert.ok(e.terms.length >= 1, e.id);
    for (const t of e.terms) assert.match(t.url, /^https:\/\//);
    assert.equal(e.reviewExpiresOn, "2027-06-18");
    assert.equal(e.retention.refreshRenewsOldData, false);
  }
});

test("personal Instagram and Facebook profiles have no API coverage; manual links still work", () => {
  const personal = CAPABILITY_REGISTER.filter(x => x.accountType === "instagram_personal" || x.accountType === "facebook_profile");
  assert.ok(personal.some(e => e.operation === "link.manual_submit" && e.status === "verified"));
  for (const e of personal.filter(x => x.operation !== "link.manual_submit")) {
    assert.equal(e.status, "blocked", e.id);
  }
});

test("TikTok rival metrics have no approved route", () => {
  const rival = CAPABILITY_REGISTER.filter(e => e.platform === "tiktok" && e.scope === "rival_public" && e.operation !== "link.manual_submit");
  assert.ok(rival.length >= 6);
  assert.ok(rival.every(e => e.status === "blocked"));
});

test("findEvidence returns the single match, null for none, and throws on duplicates", () => {
  const q = { platform: "youtube", accountType: "youtube_channel", operation: "post.read_public_metrics", scope: "rival_public", route: "api_hosted" } as const;
  assert.equal(findEvidence(CAPABILITY_REGISTER, q)?.platform, "youtube");
  assert.equal(findEvidence(CAPABILITY_REGISTER, { ...q, route: "local_browser" }), null);
  const dup = CAPABILITY_REGISTER.find(e => e.platform === "youtube" && e.operation === "post.read_public_metrics")!;
  assert.throws(() => findEvidence([dup, { ...dup, id: "other" }], q), /Duplicate/);
});

test("registerSummary yields one row per entry with a reason", () => {
  const rows = registerSummary(CAPABILITY_REGISTER);
  assert.equal(rows.length, CAPABILITY_REGISTER.length);
  for (const r of rows) assert.ok(r.reason.length > 0);
  const blocked = rows.find(r => r.status === "blocked");
  assert.ok(blocked && blocked.reason.length > 10);
});

test("own-account monitor.schedule is registered for all four platforms as documented_unverified, never verified", () => {
  for (const platform of TRENDS_PLATFORMS) {
    const entries = CAPABILITY_REGISTER.filter(e => e.platform === platform && e.scope === "own_account" && e.operation === "monitor.schedule" && e.status !== "blocked");
    assert.equal(entries.length, 1, platform);
    assert.equal(entries[0].status, "documented_unverified", platform);
    assert.ok(entries[0].reviewExpiresOn > REGISTER_REVIEWED_ON, platform);
  }
});

test("no rival monitor.schedule entry is verified or permitted by the production register", () => {
  for (const e of CAPABILITY_REGISTER.filter(x => x.operation === "monitor.schedule" && x.scope === "rival_public")) assert.notEqual(e.status, "verified", e.id);
});
