import assert from "node:assert/strict";
import test from "node:test";
import { META_ALLOWED_SCOPES, providerAppSummary, readProviderAppConfig, readProviderClient, trendsConnectionContext } from "./config";
import { exchangeMetaCode, metaAuthorizeUrl, readMetaGrant } from "./meta";
import { createProviderHttp, ProviderConnectionError } from "./provider-http";
import { exchangeTiktokCode, readTiktokAccount, refreshTiktokToken, tiktokAuthorizeUrl } from "./tiktok";
import { failing, fakeFetcher, TEST_ENV } from "./test-support";

const NOW = new Date("2026-12-18T12:00:00.000Z");

test("missing app id or secret is not configured, and no client is built", () => {
  assert.equal(providerAppSummary("estio", "meta", {}).configured, false);
  assert.equal(readProviderClient("estio", "meta", {}), null);
  assert.equal(readProviderAppConfig("estio", "meta", { STUDIO_TRENDS_META_ESTIO_APP_ID: "id" }), null);
  assert.equal(readProviderAppConfig("estio", "tiktok", { STUDIO_TRENDS_TIKTOK_ESTIO_CLIENT_SECRET: "s" }), null);
  // Per app: the Estio pair does not configure Substo.
  assert.equal(readProviderAppConfig("substo", "meta", TEST_ENV), null);
  assert.equal(readProviderAppConfig("estio", "meta", { ...TEST_ENV, STUDIO_TRENDS_META_ESTIO_APP_SECRET: "has space" }), null);
});

test("configured summary carries no secret; product access and approval come from the environment only", () => {
  const s = providerAppSummary("estio", "tiktok", TEST_ENV);
  assert.deepEqual({ ...s }, { provider: "tiktok", app: "estio", configured: true, clientId: "tt-key-1", scopes: ["user.info.basic", "video.list"], productAccess: ["display_api"], approval: "pending", graphVersion: null });
  assert.ok(!JSON.stringify(s).includes("tt-secret-1"));
  assert.equal(providerAppSummary("estio", "tiktok", { ...TEST_ENV, STUDIO_TRENDS_TIKTOK_ESTIO_APPROVAL: "approved" }).approval, "approved");
  assert.deepEqual(providerAppSummary("estio", "tiktok", { ...TEST_ENV, STUDIO_TRENDS_TIKTOK_ESTIO_PRODUCT_ACCESS: "display_api, BAD VALUE,x;y" }).productAccess, ["display_api"]);
});

test("meta scope overrides must stay inside the allowlist", () => {
  const base = { ...TEST_ENV };
  assert.deepEqual(providerAppSummary("estio", "meta", base).scopes, ["instagram_basic", "pages_show_list", "pages_read_engagement"]);
  assert.deepEqual(providerAppSummary("estio", "meta", { ...base, STUDIO_TRENDS_META_ESTIO_SCOPES: "instagram_basic,instagram_manage_insights" }).scopes, ["instagram_basic", "instagram_manage_insights"]);
  assert.deepEqual(providerAppSummary("estio", "meta", { ...base, STUDIO_TRENDS_META_ESTIO_SCOPES: "instagram_basic,ads_management" }).scopes, ["instagram_basic", "pages_show_list", "pages_read_engagement"]);
  assert.ok(META_ALLOWED_SCOPES.every(s => /^[a-z_]+$/.test(s)));
  assert.equal(providerAppSummary("estio", "meta", { ...base, STUDIO_TRENDS_META_GRAPH_VERSION: "bogus" }).graphVersion, "v24.0");
});

test("the encryption context binds app, user, provider and purpose", () => {
  const all = new Set([
    trendsConnectionContext("estio", "u1", "meta", "access"), trendsConnectionContext("substo", "u1", "meta", "access"), trendsConnectionContext("estio", "u2", "meta", "access"),
    trendsConnectionContext("estio", "u1", "tiktok", "access"), trendsConnectionContext("estio", "u1", "meta", "refresh"), trendsConnectionContext("estio", "u1", "meta", "oauth"),
  ]);
  assert.equal(all.size, 6);
});

test("provider http only reaches the fixed host, over https, and never leaks the body in an error", async () => {
  const { fetcher, log } = fakeFetcher({ "GET graph.facebook.com/": { ok: true } });
  const http = createProviderHttp("meta", fetcher);
  assert.deepEqual(await http.json("https://graph.facebook.com/v24.0/me"), { ok: true });
  for (const url of ["https://evil.example/v24.0/me", "http://graph.facebook.com/v24.0/me", "https://graph.facebook.com.evil.example/x", "https://user:pw@graph.facebook.com/x", "https://graph.facebook.com:8443/x", "https://open.tiktokapis.com/v2/", "not a url"]) {
    await assert.rejects(http.json(url), (e: unknown) => e instanceof ProviderConnectionError && e.code === "blocked", url);
  }
  assert.equal(log.length, 1);
  const tiktok = createProviderHttp("tiktok", fetcher);
  await assert.rejects(tiktok.json("https://graph.facebook.com/v24.0/me"), (e: unknown) => e instanceof ProviderConnectionError && e.code === "blocked");
});

test("provider http maps failures to codes without provider text", async () => {
  const run = (answer: Response | (() => never)) => createProviderHttp("meta", async () => { if (typeof answer === "function") answer(); return answer as Response; }).json("https://graph.facebook.com/x");
  await assert.rejects(run(failing(400, { error: { message: "secret-code-leak" } })), (e: unknown) => e instanceof ProviderConnectionError && e.code === "rejected" && !String((e as Error).message).includes("secret"));
  await assert.rejects(run(failing(503)), (e: unknown) => (e as ProviderConnectionError).code === "unavailable");
  await assert.rejects(run(failing(429)), (e: unknown) => (e as ProviderConnectionError).code === "unavailable");
  await assert.rejects(run(new Response("<html>", { status: 200 })), (e: unknown) => (e as ProviderConnectionError).code === "invalid_response");
  await assert.rejects(run((() => { throw new Error("network down token=abc"); })), (e: unknown) => (e as ProviderConnectionError).code === "unreachable" && !String((e as Error).message).includes("abc"));
});

test("meta: authorize URL, code exchange in POST forms (secret never in a URL) and granted permissions from the provider", async () => {
  const client = readProviderClient("estio", "meta", TEST_ENV)!;
  const url = new URL(metaAuthorizeUrl(client, "https://estio.example/account/connections/meta-trends/callback", "STATE"));
  assert.equal(url.host, "www.facebook.com");
  assert.equal(url.searchParams.get("client_id"), "meta-app-1");
  assert.equal(url.searchParams.get("state"), "STATE");
  assert.ok(!url.href.includes("meta-secret-1"));
  const { fetcher, log } = fakeFetcher({
    "POST graph.facebook.com/v24.0/oauth/access_token": (l: { body: string | null }) => new URLSearchParams(l.body ?? "").get("grant_type") === "fb_exchange_token"
      ? { access_token: "LONG", token_type: "bearer", expires_in: 5_184_000 } : { access_token: "SHORT", token_type: "bearer", expires_in: 3600 },
    "GET graph.facebook.com/v24.0/me/permissions": { data: [{ permission: "instagram_basic", status: "granted" }, { permission: "pages_show_list", status: "granted" }, { permission: "pages_read_engagement", status: "declined" }] },
    "GET graph.facebook.com/v24.0/me/accounts": { data: [
      { id: "111", name: "Page One", instagram_business_account: { id: "17841", username: "page_one", name: "Page One IG" } },
      { id: "222", name: "Page Two" }, { id: "bad id", name: "Skipped" }] },
    "GET graph.facebook.com/v24.0/me": { id: "9001" },
  });
  const http = createProviderHttp("meta", fetcher);
  const token = await exchangeMetaCode(http, client, "CODE", "https://estio.example/cb", NOW);
  assert.equal(token.accessToken, "LONG");
  assert.equal(token.expiresAt?.toISOString(), "2027-02-16T12:00:00.000Z");
  assert.ok(log.every(l => !l.url.includes("meta-secret-1") && !l.url.includes("CODE")), "secret and code only in POST bodies");
  const grant = await readMetaGrant(http, "v24.0", token.accessToken);
  assert.deepEqual(grant.scopes, ["instagram_basic", "pages_show_list"], "declined permissions are not recorded");
  assert.deepEqual(grant.accountTypes, ["instagram_professional", "facebook_page"]);
  assert.deepEqual(grant.accounts.map(a => `${a.platform}:${a.id}`), ["facebook:111", "instagram:17841", "facebook:222"]);
  assert.equal(grant.providerUserId, "9001");
  assert.ok(log.filter(l => l.method === "GET").every(l => l.headers.Authorization === "Bearer LONG" && !l.url.includes("LONG")));
});

test("meta: a rejected code and a malformed token response are errors", async () => {
  const client = readProviderClient("estio", "meta", TEST_ENV)!;
  const bad = createProviderHttp("meta", fakeFetcher({ "POST graph.facebook.com/": failing(400) }).fetcher);
  await assert.rejects(exchangeMetaCode(bad, client, "CODE", "https://x/cb", NOW), (e: unknown) => (e as ProviderConnectionError).code === "rejected");
  const odd = createProviderHttp("meta", fakeFetcher({ "POST graph.facebook.com/": { token_type: "bearer" } }).fetcher);
  await assert.rejects(exchangeMetaCode(odd, client, "CODE", "https://x/cb", NOW), (e: unknown) => (e as ProviderConnectionError).code === "invalid_response");
});

test("tiktok: authorize URL, code exchange, scopes and open_id from the provider, refresh, account name", async () => {
  const client = readProviderClient("estio", "tiktok", TEST_ENV)!;
  const url = new URL(tiktokAuthorizeUrl(client, "https://estio.example/cb", "STATE"));
  assert.equal(url.host, "www.tiktok.com");
  assert.equal(url.searchParams.get("client_key"), "tt-key-1");
  assert.equal(url.searchParams.get("scope"), "user.info.basic,video.list");
  assert.ok(!url.href.includes("tt-secret-1"));
  const { fetcher, log } = fakeFetcher({
    "POST open.tiktokapis.com/v2/oauth/token/": (l: { body: string | null }) => new URLSearchParams(l.body ?? "").get("grant_type") === "refresh_token"
      ? { access_token: "ACC2", refresh_token: "REF2", open_id: "open-1", scope: "user.info.basic,video.list", expires_in: 86400, refresh_expires_in: 31536000 }
      : { access_token: "ACC", refresh_token: "REF", open_id: "open-1", scope: "user.info.basic", expires_in: 86400, refresh_expires_in: 31536000 },
    "GET open.tiktokapis.com/v2/user/info/": { data: { user: { open_id: "open-1", display_name: "Maker" } }, error: { code: "ok" } },
  });
  const http = createProviderHttp("tiktok", fetcher);
  const grant = await exchangeTiktokCode(http, client, "CODE", "https://estio.example/cb", NOW);
  assert.deepEqual({ ...grant, expiresAt: grant.expiresAt?.toISOString(), refreshExpiresAt: grant.refreshExpiresAt?.toISOString() },
    { accessToken: "ACC", refreshToken: "REF", expiresAt: "2026-12-19T12:00:00.000Z", refreshExpiresAt: "2027-12-18T12:00:00.000Z", scopes: ["user.info.basic"], openId: "open-1" });
  assert.deepEqual(await readTiktokAccount(http, "ACC", "fallback"), { platform: "tiktok", id: "open-1", name: "Maker", username: null, pageId: null });
  assert.equal((await refreshTiktokToken(http, client, "REF", NOW)).refreshToken, "REF2");
  assert.ok(log.every(l => !l.url.includes("tt-secret-1") && !l.url.includes("CODE") && !l.url.includes("REF")));
  const rejected = createProviderHttp("tiktok", fakeFetcher({ "POST open.tiktokapis.com/": { error: "invalid_grant", error_description: "bad code" } }).fetcher);
  await assert.rejects(exchangeTiktokCode(rejected, client, "CODE", "https://x/cb", NOW), (e: unknown) => (e as ProviderConnectionError).code === "rejected");
});
