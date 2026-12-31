import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { decryptStudioSecret } from "../../secrets";
import { createTrendsOAuthFlow, type TrendsOAuthProfile } from "./oauth-flow";
import { trendsConnectionContext } from "./config";
import { fakeDb, fakeFetcher, failing, TEST_ENV } from "./test-support";

const ORIGIN = "https://estio.example";
const profile: TrendsOAuthProfile = { brand: "estio", userId: "user_1", sessionId: "sess_1", origin: ORIGIN };
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const NOW = new Date("2026-12-18T12:00:00.000Z");

const metaRoutes = {
  "POST graph.facebook.com/v24.0/oauth/access_token": (l: { body: string | null }) => new URLSearchParams(l.body ?? "").get("grant_type") === "fb_exchange_token"
    ? { access_token: "LONG_META_TOKEN", expires_in: 5_184_000 } : { access_token: "SHORT_META_TOKEN", expires_in: 3600 },
  "GET graph.facebook.com/v24.0/me/permissions": { data: [{ permission: "instagram_basic", status: "granted" }, { permission: "pages_show_list", status: "granted" }] },
  "GET graph.facebook.com/v24.0/me/accounts": { data: [{ id: "111", name: "Page One", instagram_business_account: { id: "17841", username: "page_one" } }] },
  "GET graph.facebook.com/v24.0/me": { id: "9001" },
};
const tiktokRoutes = {
  "POST open.tiktokapis.com/v2/oauth/token/": { access_token: "TT_ACCESS", refresh_token: "TT_REFRESH", open_id: "open-1", scope: "user.info.basic,video.list", expires_in: 86400, refresh_expires_in: 31536000 },
  "GET open.tiktokapis.com/v2/user/info/": { data: { user: { open_id: "open-1", display_name: "Maker" } } },
  "POST open.tiktokapis.com/v2/oauth/revoke/": {},
};

function setup(over: { profile?: TrendsOAuthProfile | null; routes?: Record<string, unknown>; rpc?: (args: Record<string, unknown>) => boolean; env?: Record<string, string> } = {}) {
  const f = fakeFetcher(over.routes ?? { ...metaRoutes, ...tiktokRoutes });
  const d = fakeDb({ call: {
    platform_trends_oauth: args => (over.rpc ? over.rpc(args) : true),
    platform_trends_clear_connection: () => ({ cleared: true, sharesRevoked: 1 }),
  }, rows: () => [] });
  const flow = createTrendsOAuthFlow({ getProfile: async () => (over.profile === undefined ? profile : over.profile), db: d.db, fetcher: f.fetcher, env: over.env ?? TEST_ENV, now: () => NOW });
  return { flow, ...d, ...f };
}
const post = (body: string, origin: string | null = ORIGIN) => new Request(`${ORIGIN}/account/connections/meta-trends/start`, {
  method: "POST", headers: { ...(origin ? { origin } : {}), "content-type": "application/x-www-form-urlencoded" }, body });
const cookieOf = (response: Response) => response.headers.get("set-cookie")!.split(";")[0].split("=").slice(1).join("=");
const callback = (provider: string, cookie: string | null, query: string) => new Request(`http://internal:3000/account/connections/${provider}-trends/callback?${query}`, { headers: cookie ? { cookie: `platform-${provider}-trends-oauth=${cookie}` } : {} });
const location = (response: Response) => response.headers.get("location") ?? "";

async function begin(provider: "meta" | "tiktok", s = setup()) {
  const response = await s.flow.start(provider, post("consent=yes"));
  assert.equal(response.status, 303);
  const target = new URL(location(response));
  return { s, response, target, state: target.searchParams.get("state")!, cookie: cookieOf(response) };
}

test("start: needs a session, a matching Origin and exactly one consent", async () => {
  assert.equal((await setup({ profile: null }).flow.start("meta", post("consent=yes"))).status, 401);
  assert.equal((await setup().flow.start("meta", post("consent=yes", "https://evil.example"))).status, 403);
  assert.equal((await setup().flow.start("meta", post("consent=yes", null))).status, 403);
  for (const body of ["", "consent=no", "consent=yes&consent=yes", "other=1"]) {
    const s = setup();
    const response = await s.flow.start("meta", post(body));
    assert.equal(location(response), `${ORIGIN}/settings/connections/social?trends=meta-consent-required`, body);
    assert.equal(s.calls.length, 0, "no state is stored without consent");
  }
  const s = setup();
  const big = await s.flow.start("meta", post("consent=yes&x=" + "a".repeat(20_000)));
  assert.match(location(big), /meta-consent-required/);
});

test("start: not configured is a state, not a working flow", async () => {
  for (const provider of ["meta", "tiktok"] as const) {
    const s = setup({ env: { STUDIO_SECRETS_KEY: TEST_ENV.STUDIO_SECRETS_KEY } });
    assert.match(location(await s.flow.start(provider, post("consent=yes"))), new RegExp(`${provider}-not-configured`));
    assert.equal(s.calls.length, 0);
    const noKey = setup({ env: { ...TEST_ENV, STUDIO_SECRETS_KEY: "" } });
    assert.match(location(await noKey.flow.start(provider, post("consent=yes"))), /not-configured/);
  }
});

test("start: stores only the state hash, seals the cookie, and sends the browser to the fixed provider dialog", async () => {
  const { s, target, state, response, cookie } = await begin("meta");
  assert.equal(target.host, "www.facebook.com");
  assert.equal(target.searchParams.get("redirect_uri"), `${ORIGIN}/account/connections/meta-trends/callback`);
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(s.calls[0].args, { p_action: "begin", p_app: "estio", p_user: "user_1", p_provider: "meta", p_session_hash: sha("sess_1"), p_state_hash: sha(state) });
  assert.ok(!JSON.stringify(s.calls).includes(state), "the raw state is never stored");
  assert.match(response.headers.get("set-cookie")!, /HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
  assert.match(response.headers.get("set-cookie")!, /Path=\/account\/connections\/meta-trends;/);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  // The cookie is sealed under the oauth context of this app, user and provider.
  const sealed = JSON.parse(Buffer.from(cookie, "base64url").toString("utf8"));
  const inner = JSON.parse(decryptStudioSecret(sealed, trendsConnectionContext("estio", "user_1", "meta", "oauth"), TEST_ENV));
  assert.equal(inner.state, state);
  assert.throws(() => decryptStudioSecret(sealed, trendsConnectionContext("estio", "user_1", "tiktok", "oauth"), TEST_ENV));
  assert.throws(() => decryptStudioSecret(sealed, trendsConnectionContext("estio", "user_2", "meta", "oauth"), TEST_ENV));
  const tiktok = await begin("tiktok");
  assert.equal(tiktok.target.host, "www.tiktok.com");
  assert.equal(tiktok.target.searchParams.get("client_key"), "tt-key-1");
});

test("callback (meta): consumes the state once, exchanges, stores sealed tokens and records the provider's grant", async () => {
  const { s, state, cookie } = await begin("meta");
  s.calls.length = 0;
  const response = await s.flow.finish("meta", callback("meta", cookie, `code=THE_CODE&state=${state}`));
  assert.equal(location(response), `${ORIGIN}/settings/connections/social?trends=meta-connected`);
  assert.deepEqual(s.calls.map(c => (c.args as { p_action: string }).p_action), ["consume", "commit"]);
  const commit = s.calls[1].args as Record<string, unknown>;
  assert.deepEqual(commit.p_scopes, ["instagram_basic", "pages_show_list"]);
  assert.deepEqual(commit.p_account_types, ["instagram_professional", "facebook_page"]);
  assert.deepEqual(commit.p_product_access, []);
  assert.equal(commit.p_client_id, "meta-app-1");
  assert.equal(commit.p_refresh_cipher, null);
  assert.equal(commit.p_expires_at, "2027-02-16T12:00:00.000Z");
  const cipher = commit.p_access_cipher as Parameters<typeof decryptStudioSecret>[0];
  assert.equal(decryptStudioSecret(cipher, trendsConnectionContext("estio", "user_1", "meta", "access"), TEST_ENV), "LONG_META_TOKEN");
  assert.throws(() => decryptStudioSecret(cipher, trendsConnectionContext("estio", "user_1", "meta", "refresh"), TEST_ENV));
  assert.throws(() => decryptStudioSecret(cipher, trendsConnectionContext("estio", "user_9", "meta", "access"), TEST_ENV));
  const everything = JSON.stringify([s.calls, location(response), [...response.headers]]);
  for (const secret of ["LONG_META_TOKEN", "SHORT_META_TOKEN", "meta-secret-1", "THE_CODE"]) assert.ok(!everything.includes(secret), `${secret} must not appear in calls or redirects`);
  assert.equal(JSON.stringify(commit.p_external_accounts).includes("LONG_META"), false);
  assert.match(response.headers.get("set-cookie")!, /Max-Age=0/);
});

test("callback (tiktok): stores access and refresh ciphertext and product access from the configuration", async () => {
  const { s, state, cookie } = await begin("tiktok");
  s.calls.length = 0;
  const response = await s.flow.finish("tiktok", callback("tiktok", cookie, `code=C&state=${state}`));
  assert.equal(location(response), `${ORIGIN}/settings/connections/social?trends=tiktok-connected`);
  const commit = s.calls[1].args as Record<string, unknown>;
  assert.deepEqual(commit.p_scopes, ["user.info.basic", "video.list"]);
  assert.deepEqual(commit.p_product_access, ["display_api"]);
  assert.deepEqual(commit.p_account_types, ["tiktok_user"]);
  assert.equal(commit.p_provider_user_id, "open-1");
  assert.equal(decryptStudioSecret(commit.p_refresh_cipher as never, trendsConnectionContext("estio", "user_1", "tiktok", "refresh"), TEST_ENV), "TT_REFRESH");
  assert.equal(commit.p_refresh_expires_at, "2027-12-18T12:00:00.000Z");
  assert.ok(!JSON.stringify(s.calls).includes("TT_ACCESS") && !JSON.stringify(s.calls).includes("TT_REFRESH"));
});

test("callback: product access is never taken from the request", async () => {
  const { s, state, cookie } = await begin("tiktok");
  s.calls.length = 0;
  await s.flow.finish("tiktok", callback("tiktok", cookie, `code=C&state=${state}&product_access=display_api&scope=admin`));
  assert.deepEqual((s.calls[1].args as { p_product_access: string[] }).p_product_access, ["display_api"]);
  const none = setup({ env: { ...TEST_ENV, STUDIO_TRENDS_TIKTOK_ESTIO_PRODUCT_ACCESS: "" } });
  const b = await begin("tiktok", none);
  none.calls.length = 0;
  await none.flow.finish("tiktok", callback("tiktok", b.cookie, `code=C&state=${b.state}&product_access=display_api`));
  assert.deepEqual((none.calls[1].args as { p_product_access: string[] }).p_product_access, []);
});

test("callback: a state is refused when missing, forged, expired, for another session, user, provider or app", async () => {
  const { s, state, cookie } = await begin("meta");
  const refused = async (flow: typeof s.flow, request: Request, label: string) => {
    s.calls.length = 0;
    const r = await flow.finish("meta", request);
    assert.match(location(r), /meta-invalid-state/, label);
    assert.equal(s.calls.length, 0, `${label}: no database call`);
  };
  await refused(s.flow, callback("meta", null, `code=C&state=${state}`), "no cookie");
  await refused(s.flow, callback("meta", cookie, `code=C&state=${"A".repeat(43)}`), "wrong state");
  await refused(s.flow, callback("meta", cookie, "code=C"), "no state");
  await refused(s.flow, callback("meta", cookie, `code=C&state=${state}&state=${state}`), "two states");
  await refused(s.flow, callback("meta", "garbage", `code=C&state=${state}`), "garbage cookie");
  const other = (p: TrendsOAuthProfile) => createTrendsOAuthFlow({ getProfile: async () => p, db: s.db, fetcher: s.fetcher, env: TEST_ENV, now: () => NOW });
  await refused(other({ ...profile, sessionId: "sess_2" }), callback("meta", cookie, `code=C&state=${state}`), "another session");
  await refused(other({ ...profile, userId: "user_2" }), callback("meta", cookie, `code=C&state=${state}`), "another user");
  await refused(other({ ...profile, origin: "https://other.example" }), callback("meta", cookie, `code=C&state=${state}`), "another origin");
  const late = createTrendsOAuthFlow({ getProfile: async () => profile, db: s.db, fetcher: s.fetcher, env: TEST_ENV, now: () => new Date(NOW.getTime() + 11 * 60_000) });
  await refused(late, callback("meta", cookie, `code=C&state=${state}`), "expired");
  // A TikTok callback cannot use a Meta cookie, even if the cookie name were copied.
  s.calls.length = 0;
  const swapped = await s.flow.finish("tiktok", new Request(`${ORIGIN}/account/connections/tiktok-trends/callback?code=C&state=${state}`, { headers: { cookie: `platform-tiktok-trends-oauth=${cookie}` } }));
  assert.match(location(swapped), /tiktok-invalid-state/);
});

test("callback: the database refuses a replayed state, so nothing is exchanged or stored", async () => {
  let consumed = false;
  const s = setup({ rpc: args => { if (args.p_action === "consume") { const ok = !consumed; consumed = true; return ok; } return true; } });
  const b = await begin("meta", s);
  const request = () => callback("meta", b.cookie, `code=C&state=${b.state}`);
  assert.match(location(await s.flow.finish("meta", request())), /meta-connected/);
  const fetchesAfterFirst = s.log.length;
  assert.match(location(await s.flow.finish("meta", request())), /meta-invalid-state/);
  assert.equal(s.log.length, fetchesAfterFirst, "no provider call on a replay");
  assert.equal(s.calls.filter(c => (c.args as { p_action: string }).p_action === "commit").length, 1);
});

test("callback: denial, a missing code, a rejected code, an unreachable provider and no granted scope never connect", async () => {
  const cases: Array<[string, string, Record<string, unknown> | undefined, RegExp]> = [
    ["denied", "error=access_denied&state=%S", undefined, /meta-not-connected/],
    ["no code", "state=%S", undefined, /meta-not-connected/],
    ["two codes", "code=a&code=b&state=%S", undefined, /meta-not-connected/],
    ["huge code", `code=${"a".repeat(5000)}&state=%S`, undefined, /meta-not-connected/],
    ["rejected", "code=C&state=%S", { ...metaRoutes, "POST graph.facebook.com/v24.0/oauth/access_token": failing(400) }, /meta-not-connected/],
    ["provider down", "code=C&state=%S", { ...metaRoutes, "POST graph.facebook.com/v24.0/oauth/access_token": failing(503) }, /meta-unavailable/],
    ["no scope granted", "code=C&state=%S", { ...metaRoutes, "GET graph.facebook.com/v24.0/me/permissions": { data: [{ permission: "instagram_basic", status: "declined" }] } }, /meta-consent-missing/],
  ];
  for (const [label, query, routes, expected] of cases) {
    const s = setup(routes ? { routes } : {});
    const b = await begin("meta", s);
    s.calls.length = 0;
    const r = await s.flow.finish("meta", callback("meta", b.cookie, query.replace("%S", b.state)));
    assert.match(location(r), expected, label);
    assert.ok(!s.calls.some(c => (c.args as { p_action: string }).p_action === "commit"), `${label}: nothing committed`);
  }
});

test("remove: Origin checked, owner only, revokes at TikTok on a best-effort basis, and clears locally even when TikTok fails", async () => {
  assert.equal((await setup({ profile: null }).flow.remove("meta", post(""))).status, 401);
  assert.equal((await setup().flow.remove("meta", post("", "https://evil.example"))).status, 403);
  const s = setup();
  const r = await s.flow.remove("meta", post(""));
  assert.equal(location(r), `${ORIGIN}/settings/connections/social?trends=meta-removed`);
  assert.deepEqual(s.calls.map(c => c.fn), ["platform_trends_clear_connection"]);
  assert.deepEqual(s.calls[0].args, { p_app: "estio", p_user: "user_1", p_provider: "meta" });
  assert.equal(s.log.length, 0, "no provider call for Meta");
  // TikTok: the stored access token is opened and sent to the revoke endpoint.
  const access = (await import("../../secrets")).encryptStudioSecret("TT_ACCESS", trendsConnectionContext("estio", "user_1", "tiktok", "access"), TEST_ENV);
  const f = fakeFetcher(tiktokRoutes);
  const d = fakeDb({ call: { platform_trends_clear_connection: () => ({ cleared: true, sharesRevoked: 0 }) }, rows: () => [{ status: "active", access_cipher: access, version: "v" }] });
  const flow = createTrendsOAuthFlow({ getProfile: async () => profile, db: d.db, fetcher: f.fetcher, env: TEST_ENV, now: () => NOW });
  assert.match(location(await flow.remove("tiktok", post(""))), /tiktok-removed/);
  assert.equal(f.log.length, 1);
  assert.equal(f.log[0].url, "https://open.tiktokapis.com/v2/oauth/revoke/");
  assert.ok(f.log[0].body!.includes("token=TT_ACCESS"));
  const down = fakeFetcher({ "POST open.tiktokapis.com/": failing(503) });
  const flow2 = createTrendsOAuthFlow({ getProfile: async () => profile, db: d.db, fetcher: down.fetcher, env: TEST_ENV, now: () => NOW });
  assert.match(location(await flow2.remove("tiktok", post(""))), /tiktok-removed/);
  assert.equal(d.calls.filter(c => c.fn === "platform_trends_clear_connection").length, 2);
});
