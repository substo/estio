import assert from "node:assert/strict";
import test from "node:test";
import { createConnectionsService } from "./service";
import { createConnectionsRouteHandlers } from "./route-handlers";
import type { TrendsInboxAccess } from "../inbox-service";
import type { TrendsConnection } from "../contract";
import { fakeDb } from "./test-support";

const access = (over: Partial<TrendsInboxAccess> = {}, userId = "user_me"): TrendsInboxAccess => ({
  access: { app: "estio", userId, locationId: "loc_a", locationName: "A", role: "USER" }, member: true, isAdmin: false, available: true, enabled: true, settingsVersion: 1, ...over });
const conn = (over: Partial<TrendsConnection> = {}): TrendsConnection => ({ id: "meta_instagram:estio:user_me", app: "estio", platform: "instagram", ownerUserId: "user_me", accountType: "instagram_professional",
  grantedPermissions: ["instagram_basic"], productAccess: [], status: "active", expiresAt: null, version: "SECRET-VERSION", sharedLocationIds: [], ...over });

function setup(over: { ctx?: TrendsInboxAccess | null; sources?: Record<string, TrendsConnection | null>; shares?: string[]; impersonating?: boolean; share?: (a: Record<string, unknown>) => unknown } = {}) {
  const d = fakeDb({
    call: { studio_trends_share_connection: a => (over.share ? over.share(a) : { shared: a.p_share, changed: true }) },
    rows: sql => sql.includes("studio_trends_connection_shares") ? (over.shares ?? []).map(id => ({ connection_id: id }))
      : sql.includes("platform_trends_connections") ? [{ clerk_user_id: "user_me", provider: "meta", external_accounts: [{ platform: "instagram", name: "My IG", username: "mine" }] }, { clerk_user_id: "user_other", provider: "tiktok", external_accounts: [{ platform: "tiktok", name: "Other Maker", username: null }] }]
      : sql.includes('"User"') ? [{ clerk_id: "user_other", name: "Olivia Owner" }] : [] });
  const service = createConnectionsService({ db: d.db, getAccess: async () => (over.ctx === undefined ? access() : over.ctx), isImpersonating: async () => over.impersonating ?? false,
    source: { async load(q) { return over.sources?.[q.connectionId] ?? null; } } });
  return { service, ...d };
}

test("list: own connections and connections shared with this Location, with owner names and no secrets", async () => {
  const s = setup({ shares: ["tiktok:estio:user_other", "meta_facebook:estio:user_gone"], sources: {
    "meta_instagram:estio:user_me": conn({ sharedLocationIds: ["loc_a"] }),
    "tiktok:estio:user_other": conn({ id: "tiktok:estio:user_other", platform: "tiktok", ownerUserId: "user_other", accountType: "tiktok_user", sharedLocationIds: ["loc_a"] }),
  } });
  const result = await s.service.list("loc_a");
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.deepEqual(result.connections.map(c => [c.id, c.relation, c.ownerName, c.accountLabel, c.sharedWithLocation]), [
    ["meta_instagram:estio:user_me", "mine", null, "@mine", true],
    ["tiktok:estio:user_other", "shared", "Olivia Owner", "Other Maker", true],
  ]);
  const text = JSON.stringify(result);
  assert.ok(!text.includes("SECRET-VERSION") && !text.includes("cipher") && !text.includes("@test"));
});

test("list: a share whose connection no longer lists this Location (stale version, removed owner) is not shown", async () => {
  const s = setup({ shares: ["tiktok:estio:user_other"], sources: { "tiktok:estio:user_other": conn({ id: "tiktok:estio:user_other", platform: "tiktok", ownerUserId: "user_other", sharedLocationIds: [] }) } });
  const result = await s.service.list("loc_a");
  assert.ok(result.ok && result.connections.length === 0);
});

test("list: needs a membership and the server switch", async () => {
  assert.deepEqual((await setup({ ctx: null }).service.list("loc_a")), { ok: false, error: { status: 403, code: "forbidden", message: "You do not have access to Studio for this Location." } });
  const notMember = await setup({ ctx: access({ member: false }) }).service.list("loc_a");
  assert.ok(!notMember.ok && notMember.error.code === "not_member");
  const off = await setup({ ctx: access({ available: false }) }).service.list("loc_a");
  assert.ok(!off.ok && off.error.code === "trends_unavailable");
});

test("share: owner only, never for another user's id, never while impersonating", async () => {
  const s = setup();
  const ok = await s.service.setShare("loc_a", { connectionId: "meta_instagram:estio:user_me", share: true });
  assert.deepEqual(ok, { ok: true, shared: true, changed: true });
  assert.deepEqual(s.calls[0].args, { p_location_id: "loc_a", p_app: "estio", p_user: "user_me", p_connection_id: "meta_instagram:estio:user_me", p_share: true });
  for (const id of ["meta_instagram:estio:user_other", "meta_instagram:substo:user_me", "garbage", "tiktok:estio:"]) {
    const r = await s.service.setShare("loc_a", { connectionId: id, share: true });
    assert.ok(!r.ok, id);
  }
  assert.equal(s.calls.length, 1, "no SQL call for a refused id");
  const imp = await setup({ impersonating: true }).service.setShare("loc_a", { connectionId: "meta_instagram:estio:user_me", share: true });
  assert.ok(!imp.ok && imp.error.status === 403);
  const nonMember = await setup({ ctx: access({ member: false }) }).service.setShare("loc_a", { connectionId: "meta_instagram:estio:user_me", share: true });
  assert.ok(!nonMember.ok && nonMember.error.code === "not_member");
});

test("share: database refusals map to plain failures without database text", async () => {
  const fail = (code: string) => setup({ share: () => { throw Object.assign(new Error("relation studio.secret does not exist"), { code }); } });
  const run = async (code: string) => { const r = await fail(code).service.setShare("loc_a", { connectionId: "meta_instagram:estio:user_me", share: true }); assert.ok(!r.ok); return r.ok ? null : r.error; };
  assert.equal((await run("55000"))?.code, "connection_not_active");
  assert.equal((await run("42501"))?.code, "not_member");
  assert.equal((await run("22023"))?.code, "invalid_request");
  const other = await run("XX000");
  assert.equal(other?.status, 503);
  assert.ok(!JSON.stringify(other).includes("secret"));
});

const request = (body: unknown, headers: Record<string, string> = { origin: "https://estio.example", host: "estio.example" }, raw?: string) =>
  new Request("https://estio.example/api/studio/trends/connections/share", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: raw ?? JSON.stringify(body) });

test("route handlers: Origin check, strict body, 8 KiB bound, no-store", async () => {
  const s = setup();
  const h = createConnectionsRouteHandlers(s.service);
  const okBody = { connectionId: "meta_instagram:estio:user_me", share: true };
  const good = await h.share(request(okBody), "loc_a");
  assert.equal(good.status, 200);
  assert.equal(good.headers.get("cache-control"), "no-store");
  assert.deepEqual(await good.json(), { shared: true, changed: true });
  assert.equal((await h.share(request(okBody, { origin: "https://evil.example", host: "estio.example" }), "loc_a")).status, 403);
  assert.equal((await h.share(request(okBody, {}), "loc_a")).status, 403);
  assert.equal((await h.share(request({ ...okBody, extra: 1 }), "loc_a")).status, 400);
  assert.equal((await h.share(request({ connectionId: "x", share: "yes" }), "loc_a")).status, 400);
  assert.equal((await h.share(request(null, undefined, "{not json"), "loc_a")).status, 400);
  assert.equal((await h.share(request(null, undefined, JSON.stringify({ connectionId: "a".repeat(9000), share: true })), "loc_a")).status, 413);
  const list = await h.list(new Request("https://estio.example/api/studio/trends/connections"), "loc_a");
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("cache-control"), "no-store");
  const broken = createConnectionsRouteHandlers({ list: async () => { throw new Error("db password leaked"); }, setShare: async () => { throw new Error("x"); } });
  const failed = await broken.list(new Request("https://estio.example/x"), "loc_a");
  assert.equal(failed.status, 503);
  assert.ok(!(await failed.text()).includes("password"));
});
