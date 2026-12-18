import assert from "node:assert/strict";
import test from "node:test";
import { CAPABILITY_REGISTER } from "./capability-register";
import { decideTrendsCapability, recheckGrant } from "./capability-policy";
import { TRENDS_OPERATIONS, TRENDS_PLATFORMS, PLATFORM_ACCOUNT_TYPES, TRENDS_SCOPES, type CapabilityGrant, type TrendsDecision, type TrendsDenyReason } from "./contract";
import {
  ACTOR_MEMBER, ACTOR_OUTSIDER, ACTOR_OWNER, IG_PERMS, LOC_ESTIO_A, LOC_ESTIO_B, LOC_SUBSTO_A, NOW, TEST_REGISTER, USER_MEMBER,
  makeConnection, makeContext, makeManualRequest, makeRequest,
} from "./fixtures/policy-fixtures";

function allowed(d: TrendsDecision): CapabilityGrant {
  assert.ok(d.allowed, d.allowed ? "" : `${d.reason}: ${d.detail}`);
  return d.grant;
}
function denied(d: TrendsDecision, reason: TrendsDenyReason) {
  assert.equal(d.allowed, false, "expected deny");
  if (!d.allowed) { assert.equal(d.reason, reason, d.detail); assert.ok(d.detail.length > 0 && d.detail.length < 300); }
}

test("baseline: member-owned verified API request is allowed and the grant is frozen", () => {
  const g = allowed(decideTrendsCapability(makeRequest(), makeContext()));
  assert.equal(g.kind, "trends_capability_grant");
  assert.equal(g.evidenceId, "t.ig.rival.discover");
  assert.equal(g.connectionId, "conn_ig_1");
  assert.equal(g.connectionVersion, "v1");
  assert.ok(Object.isFrozen(g));
  assert.ok(Object.isFrozen(g.allowedFields));
  assert.throws(() => { (g as { evidenceId: string }).evidenceId = "x"; }, TypeError);
});

test("manual link is allowed for a plain member, with no connection and no stored data", () => {
  const g = allowed(decideTrendsCapability(
    makeManualRequest({ actor: ACTOR_MEMBER }), makeContext({ connection: null })));
  assert.equal(g.provenance, "manual_link");
  assert.equal(g.connectionId, null);
  assert.equal(g.connectionVersion, null);
  assert.equal(g.retentionMaxDays, null);
  assert.equal(g.retentionDeadline, null);
});

test("manual link ignores a supplied connection id", () => {
  const g = allowed(decideTrendsCapability(makeManualRequest({ connectionId: "conn_ig_1" }), makeContext()));
  assert.equal(g.connectionId, null);
});

test("default deny: feature disabled", () => denied(decideTrendsCapability(makeManualRequest(), makeContext({ optIn: { enabled: false } })), "feature_disabled"));

test("invalid requests are denied", () => {
  const ctx = makeContext();
  for (const bad of [
    makeRequest({ platform: "myspace" as never }), makeRequest({ accountType: "tiktok_user" }), makeRequest({ operation: "x" as never }),
    makeRequest({ scope: "x" as never }), makeRequest({ route: "x" as never }), makeRequest({ provenance: "x" as never }),
    makeRequest({ stage: "x" as never }), makeRequest({ app: "x" as never }), makeRequest({ locationId: "" }),
    makeRequest({ locationId: "l".repeat(256) }), makeRequest({ actor: { userId: "", role: "ADMIN" } }),
    makeRequest({ fields: [1 as never] }), makeRequest({ connectionId: "" }),
  ]) denied(decideTrendsCapability(bad, ctx), "invalid_request");
  denied(decideTrendsCapability(makeRequest(), makeContext({ now: new Date("nope") })), "invalid_request");
  denied(decideTrendsCapability(null as never, ctx), "invalid_request");
});

test("cross app: a substo request on an Estio Location, and an Estio connection used in Substo", () => {
  denied(decideTrendsCapability(makeRequest({ app: "substo" }), makeContext()), "cross_app");
  denied(decideTrendsCapability(makeRequest({ app: "estio" }), makeContext({ locationApp: "substo" })), "cross_app");
  denied(decideTrendsCapability(makeRequest({ app: "estio" }), makeContext({ locationApp: null })), "cross_app");
  denied(decideTrendsCapability(
    makeRequest({ app: "substo", locationId: LOC_SUBSTO_A }), makeContext({ locationApp: "substo", connection: makeConnection({ app: "estio" }) })),
  "connection_app_mismatch");
});

test("a non-member of the Location is denied, including a cross-tenant actor", () => {
  denied(decideTrendsCapability(makeRequest({ actor: ACTOR_OUTSIDER }), makeContext()), "not_member");
  denied(decideTrendsCapability(makeManualRequest({ actor: ACTOR_OUTSIDER }), makeContext()), "not_member");
});

test("local_browser and cloud_browser_device routes are not available", () => {
  for (const route of ["local_browser", "cloud_browser_device"] as const) {
    denied(decideTrendsCapability(makeRequest({ route }), makeContext()), "route_not_available");
  }
});

test("unknown operation for the account is capability_unknown", () => {
  denied(decideTrendsCapability(makeRequest({ operation: "post.read_public_metadata" }), makeContext()), "capability_unknown");
  denied(decideTrendsCapability(makeManualRequest({ route: "api_hosted" }), makeContext()), "capability_unknown");
});

test("real register: documented_unverified is denied as capability_unverified", () => {
  const ctx = makeContext({ register: CAPABILITY_REGISTER });
  denied(decideTrendsCapability(makeRequest(), ctx), "capability_unverified");
  denied(decideTrendsCapability(makeRequest({
    platform: "youtube", accountType: "youtube_channel", operation: "post.read_public_metrics", connectionId: null,
  }), ctx), "capability_unverified");
});

test("real register: blocked is denied with the blocked reason as detail", () => {
  const d = decideTrendsCapability(makeRequest({ operation: "media.access", provenance: "media" }), makeContext({ register: CAPABILITY_REGISTER }));
  denied(d, "capability_blocked");
  assert.ok(!d.allowed && /download or process/.test(d.detail));
  const personal = decideTrendsCapability(makeRequest({ accountType: "instagram_personal" }), makeContext({ register: CAPABILITY_REGISTER }));
  denied(personal, "capability_blocked");
  assert.ok(!personal.allowed && /professional accounts only/.test(personal.detail));
});

test("expired review is denied, valid on the last day", () => {
  const req = makeRequest({ platform: "tiktok", accountType: "tiktok_user", operation: "account.read_own_media", scope: "own_account", connectionId: "c_tt" });
  const conn = makeConnection({ id: "c_tt", platform: "tiktok", accountType: "tiktok_user", grantedPermissions: ["video.list"] });
  denied(decideTrendsCapability(req, makeContext({ connection: conn })), "capability_review_expired");
  allowed(decideTrendsCapability(req, makeContext({ connection: conn, now: new Date("2026-12-17T23:00:00.000Z") })));
});

test("an entry that does not cover the app is denied", () => {
  const req = makeRequest({
    app: "substo", locationId: LOC_SUBSTO_A, platform: "youtube", accountType: "youtube_channel", operation: "account.read_own_media",
    scope: "own_account", connectionId: "c_yt",
  });
  const conn = makeConnection({ id: "c_yt", app: "substo", platform: "youtube", accountType: "youtube_channel", grantedPermissions: ["https://www.googleapis.com/auth/youtube.readonly"] });
  denied(decideTrendsCapability(req, makeContext({ locationApp: "substo", connection: conn })), "capability_app_not_covered");
  allowed(decideTrendsCapability({ ...req, app: "estio", locationId: LOC_ESTIO_A }, makeContext({ connection: { ...conn, app: "estio" } })));
});

test("provenance must match the evidence", () => {
  denied(decideTrendsCapability(makeRequest({ provenance: "manual_link" }), makeContext()), "provenance_mismatch");
  denied(decideTrendsCapability(makeManualRequest({ provenance: "on_demand_api" }), makeContext()), "provenance_mismatch");
  denied(decideTrendsCapability(makeRequest({ provenance: "derived_score" }), makeContext()), "provenance_mismatch");
});

test("scheduled read without a verified monitor entry is monitor_not_permitted", () => {
  const req = makeRequest({
    platform: "facebook", accountType: "facebook_page", provenance: "scheduled_monitor", connectionId: "c_fb",
  });
  denied(decideTrendsCapability(req, makeContext()), "monitor_not_permitted");
  // Real register: monitor entry exists but is unverified, so still denied (read itself is unverified first).
  denied(decideTrendsCapability(makeRequest({ provenance: "scheduled_monitor" }), makeContext({ register: CAPABILITY_REGISTER })), "capability_unverified");
});

test("scheduled read with a verified monitor entry needs a connection shared with the Location", () => {
  const req = makeRequest({ provenance: "scheduled_monitor" });
  denied(decideTrendsCapability(req, makeContext()), "connection_not_shared_with_location");
  const shared = makeConnection({ sharedLocationIds: [LOC_ESTIO_A] });
  const g = allowed(decideTrendsCapability(req, makeContext({ connection: shared })));
  assert.equal(g.provenance, "scheduled_monitor");
  // Shared with another Location only: still denied.
  denied(decideTrendsCapability(req, makeContext({ connection: makeConnection({ sharedLocationIds: [LOC_ESTIO_B] }) })), "connection_not_shared_with_location");
});

test("scheduled read on a not-required connection (YouTube) with a verified monitor entry", () => {
  const req = makeRequest({
    platform: "youtube", accountType: "youtube_channel", operation: "post.read_public_metrics", provenance: "scheduled_monitor", connectionId: null,
  });
  allowed(decideTrendsCapability(req, makeContext({ connection: null })));
  denied(decideTrendsCapability({ ...req, actor: ACTOR_MEMBER }, makeContext({ connection: null })), "role_required");
});

test("monitor.schedule by a MEMBER needs ADMIN", () => {
  const base = { operation: "monitor.schedule", provenance: "scheduled_monitor", fields: [] } as const;
  const ctx = makeContext({ connection: makeConnection({ sharedLocationIds: [LOC_ESTIO_A] }) });
  denied(decideTrendsCapability(makeRequest({ ...base, actor: ACTOR_MEMBER }), ctx), "role_required");
  allowed(decideTrendsCapability(makeRequest({ ...base, actor: ACTOR_OWNER }), ctx));
});

test("connection required, missing, wrong app and wrong platform", () => {
  denied(decideTrendsCapability(makeRequest({ connectionId: null }), makeContext()), "connection_required");
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: null })), "connection_missing");
  denied(decideTrendsCapability(makeRequest({ connectionId: "other" }), makeContext()), "connection_missing");
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ app: "substo" }) })), "connection_app_mismatch");
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ platform: "facebook" }) })), "connection_platform_mismatch");
});

test("a connection owned by another user and not shared is denied; shared with this Location is allowed", () => {
  const req = makeRequest({ actor: ACTOR_MEMBER });
  denied(decideTrendsCapability(req, makeContext()), "connection_not_owned");
  allowed(decideTrendsCapability(req, makeContext({ connection: makeConnection({ sharedLocationIds: [LOC_ESTIO_A] }) })));
  allowed(decideTrendsCapability(makeRequest({ actor: { userId: USER_MEMBER, role: "MEMBER" } }), makeContext({ connection: makeConnection({ ownerUserId: USER_MEMBER }) })));
});

test("a connection shared with loc_estio_b is not usable from loc_estio_a by another user", () => {
  const conn = makeConnection({ sharedLocationIds: [LOC_ESTIO_B] });
  denied(decideTrendsCapability(makeRequest({ actor: ACTOR_MEMBER, locationId: LOC_ESTIO_A }), makeContext({ connection: conn })), "connection_not_owned");
  allowed(decideTrendsCapability(makeRequest({ actor: ACTOR_MEMBER, locationId: LOC_ESTIO_B }), makeContext({ connection: conn })));
});

test("revoked, expired by status, expired by date and needs_reconnect connections are denied", () => {
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ status: "revoked" }) })), "connection_revoked");
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ status: "expired" }) })), "connection_expired");
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ expiresAt: "2026-12-18T11:59:59.000Z" }) })), "connection_expired");
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ expiresAt: NOW.toISOString() }) })), "connection_expired");
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ expiresAt: "garbage" }) })), "connection_expired");
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ status: "needs_reconnect" }) })), "connection_needs_reconnect");
  allowed(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ expiresAt: "2026-12-18T12:00:01.000Z" }) })));
});

test("own-account scope needs the connection account type to match", () => {
  const req = makeRequest({ operation: "account.read_own_media", scope: "own_account" });
  denied(decideTrendsCapability(req, makeContext({ connection: makeConnection({ accountType: "instagram_personal" }) })), "account_type_mismatch");
  allowed(decideTrendsCapability(req, makeContext()));
});

test("missing permission and missing product access", () => {
  denied(decideTrendsCapability(makeRequest(), makeContext({ connection: makeConnection({ grantedPermissions: ["instagram_basic"] }) })), "missing_permission");
  const fb = makeRequest({ platform: "facebook", accountType: "facebook_page", connectionId: "c_fb" });
  const conn = makeConnection({ id: "c_fb", platform: "facebook", accountType: "facebook_page", grantedPermissions: ["pages_read_engagement"] });
  denied(decideTrendsCapability(fb, makeContext({ connection: conn })), "missing_product_access");
  allowed(decideTrendsCapability(fb, makeContext({ connection: { ...conn, productAccess: ["page_public_content_access"] } })));
});

test("fields: not permitted is denied; a subset narrows the grant; empty means all", () => {
  denied(decideTrendsCapability(makeRequest({ fields: ["username", "email"] }), makeContext()), "field_not_permitted");
  const narrow = allowed(decideTrendsCapability(makeRequest({ fields: ["username", "username", "media_count"] }), makeContext()));
  assert.deepEqual(narrow.allowedFields, ["username", "media_count"]);
  const all = allowed(decideTrendsCapability(makeRequest(), makeContext()));
  assert.deepEqual(all.allowedFields, ["username", "followers_count", "media_count", "media.id", "media.permalink", "media.like_count"]);
  assert.notEqual(all.allowedFields, TEST_REGISTER.find(e => e.id === "t.ig.rival.discover")!.allowedFields);
});

test("retention deadline is decision time plus the entry's max days", () => {
  const g = allowed(decideTrendsCapability(makeRequest(), makeContext()));
  assert.equal(g.retentionMaxDays, 90);
  assert.equal(g.retentionDeadline, "2027-03-18T12:00:00.000Z");
  const yt = allowed(decideTrendsCapability(makeRequest({
    platform: "youtube", accountType: "youtube_channel", operation: "post.read_public_metrics", connectionId: null,
  }), makeContext({ connection: null })));
  assert.equal(yt.retentionMaxDays, 30);
  assert.equal(yt.retentionDeadline, "2027-01-17T12:00:00.000Z");
  assert.equal(yt.connectionId, null);
});

test("a duplicate register entry fails closed", () => {
  const dup = TEST_REGISTER.find(e => e.id === "t.ig.rival.discover")!;
  denied(decideTrendsCapability(makeRequest(), makeContext({ register: [...TEST_REGISTER, { ...dup, id: "dup" }] })), "capability_unknown");
});

test("deny details never echo the connection id or tokens", () => {
  const d = decideTrendsCapability(makeRequest({ connectionId: "secret-token-abc" }), makeContext());
  denied(d, "connection_missing");
  assert.ok(!d.allowed && !d.detail.includes("secret-token-abc"));
});

test("recheckGrant at commit: allowed when nothing changed, returns a commit-stage grant", () => {
  const req = makeRequest();
  const ctx = makeContext();
  const first = allowed(decideTrendsCapability(req, ctx));
  const again = allowed(recheckGrant(first, req, ctx));
  assert.equal(again.stage, "commit");
  assert.equal(again.evidenceId, first.evidenceId);
});

test("recheckGrant: revocation, reconnect, member removal, opt-out and evidence change", () => {
  const req = makeRequest();
  const grant = allowed(decideTrendsCapability(req, makeContext()));
  denied(recheckGrant(grant, req, makeContext({ connection: makeConnection({ status: "revoked" }) })), "connection_revoked");
  denied(recheckGrant(grant, req, makeContext({ connection: makeConnection({ version: "v2" }) })), "connection_version_changed");
  denied(recheckGrant(grant, { ...req, actor: { ...req.actor, role: null } }, makeContext()), "not_member");
  denied(recheckGrant(grant, req, makeContext({ optIn: { enabled: false } })), "feature_disabled");
  const swapped = TEST_REGISTER.map(e => e.id === "t.ig.rival.discover" ? { ...e, id: "t.ig.rival.discover.v2" } : e);
  denied(recheckGrant(grant, req, makeContext({ register: swapped })), "evidence_changed");
});

test("recheckGrant rejects forged, unfrozen and mismatched grants", () => {
  const req = makeRequest();
  const ctx = makeContext();
  const grant = allowed(decideTrendsCapability(req, ctx));
  denied(recheckGrant({ ...grant }, req, ctx), "grant_mismatch");
  denied(recheckGrant(Object.freeze({ ...grant, locationId: LOC_ESTIO_B }), req, ctx), "grant_mismatch");
  denied(recheckGrant(Object.freeze({ ...grant, actorUserId: USER_MEMBER }), req, ctx), "grant_mismatch");
  denied(recheckGrant(null as never, req, ctx), "grant_mismatch");
});

test("recheckGrant for a manual grant needs no connection version", () => {
  const req = makeManualRequest({ actor: ACTOR_MEMBER });
  const ctx = makeContext({ connection: null });
  const grant = allowed(decideTrendsCapability(req, ctx));
  allowed(recheckGrant(grant, req, ctx));
});

test("real register: every API operation is denied (default deny)", () => {
  const ctx = makeContext({ register: CAPABILITY_REGISTER, connection: makeConnection({ grantedPermissions: [...IG_PERMS] }) });
  let checked = 0;
  for (const platform of TRENDS_PLATFORMS) {
    for (const accountType of PLATFORM_ACCOUNT_TYPES[platform]) {
      for (const operation of TRENDS_OPERATIONS) {
        if (operation === "link.manual_submit") continue;
        for (const scope of TRENDS_SCOPES) {
          for (const provenance of ["on_demand_api", "scheduled_monitor", "derived_score", "media", "processing"] as const) {
            const d = decideTrendsCapability(makeRequest({
              platform, accountType, operation, scope, provenance, connectionId: "conn_ig_1", actor: ACTOR_OWNER,
            }), ctx);
            assert.equal(d.allowed, false, `${platform}/${accountType}/${operation}/${scope}/${provenance}`);
            checked++;
          }
        }
      }
    }
  }
  assert.ok(checked > 300);
});

test("real register: manual links are the only allowed operation, for every platform and scope", () => {
  const ctx = makeContext({ register: CAPABILITY_REGISTER, connection: null });
  for (const [platform, accountType] of [["instagram", "instagram_professional"], ["tiktok", "tiktok_user"], ["facebook", "facebook_page"], ["youtube", "youtube_channel"]] as const) {
    for (const scope of TRENDS_SCOPES) {
      const g = allowed(decideTrendsCapability(makeManualRequest({ platform, accountType, scope, actor: ACTOR_MEMBER }), ctx));
      assert.equal(g.retentionDeadline, null);
    }
  }
  allowed(decideTrendsCapability(makeManualRequest({ platform: "instagram", accountType: "instagram_personal" }), ctx));
  denied(decideTrendsCapability(makeManualRequest({ platform: "facebook", accountType: "facebook_profile", route: "api_hosted" }), ctx), "capability_unknown");
  denied(decideTrendsCapability(makeManualRequest({ fields: ["caption"] }), ctx), "field_not_permitted");
});
