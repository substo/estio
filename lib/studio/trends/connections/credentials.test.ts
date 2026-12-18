import assert from "node:assert/strict";
import test from "node:test";
import { encryptStudioSecret } from "../../secrets";
import { trendsConnectionContext } from "./config";
import { readTrendsCredential, TrendsCredentialError, type TrendsCredentialErrorCode } from "./credentials";
import { failing, fakeDb, fakeFetcher, TEST_ENV } from "./test-support";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const iso = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const DAY = 86_400_000;
const seal = (token: string, provider: "meta" | "tiktok", purpose: "access" | "refresh") => encryptStudioSecret(token, trendsConnectionContext("estio", "user_1", provider, purpose), TEST_ENV);

function row(provider: "meta" | "tiktok", over: Record<string, unknown> = {}) {
  return { version: "ver-1", client_id: provider === "meta" ? "meta-app-1" : "tt-key-1", status: "active", granted_scopes: ["a"],
    access_cipher: seal("ACCESS", provider, "access"), refresh_cipher: provider === "tiktok" ? seal("REFRESH", provider, "refresh") : null,
    expires_at: iso(DAY), refresh_expires_at: provider === "tiktok" ? iso(300 * DAY) : null, ...over };
}
function setup(provider: "meta" | "tiktok", over: Record<string, unknown> = {}, routes: Record<string, unknown> = {}, store: boolean | (() => boolean) = true) {
  let current: Record<string, unknown> | null = row(provider, over);
  const f = fakeFetcher(routes);
  const d = fakeDb({ rows: () => (current ? [current] : []), call: {
    platform_trends_store_refreshed: () => (typeof store === "function" ? store() : store),
    platform_trends_mark_needs_reconnect: () => true,
  } });
  return { ...f, ...d, set: (value: Record<string, unknown> | null) => { current = value; },
    read: (platform: "instagram" | "tiktok" = provider === "meta" ? "instagram" : "tiktok", expectedVersion?: string | null) =>
      readTrendsCredential({ db: d.db, fetcher: f.fetcher, now: () => NOW, env: TEST_ENV }, { app: "estio", ownerUserId: "user_1", platform, expectedVersion }) };
}
const code = async (promise: Promise<unknown>): Promise<TrendsCredentialErrorCode | "ok"> => promise.then(() => "ok" as const, e => { assert.ok(e instanceof TrendsCredentialError, String(e)); return e.code; });

test("a valid access token is returned without a provider call, version checked", async () => {
  const s = setup("tiktok");
  const c = await s.read("tiktok", "ver-1");
  assert.deepEqual(c, { accessToken: "ACCESS", version: "ver-1", expiresAt: iso(DAY), grantedScopes: ["a"], refreshed: false });
  assert.equal(s.log.length, 0);
  assert.equal(await code(s.read("tiktok", "ver-0")), "version_changed");
  assert.ok(!s.queries[0].sql.includes("provider = 'tiktok'"), "provider is a bound value");
});

test("missing or revoked rows, other statuses, a changed client id and missing config need a reconnect or are not configured", async () => {
  const none = setup("meta"); none.set(null);
  assert.equal(await code(none.read()), "needs_reconnect");
  assert.equal(await code(setup("meta", { status: "revoked", access_cipher: null }).read()), "needs_reconnect");
  assert.equal(await code(setup("meta", { status: "needs_reconnect" }).read()), "needs_reconnect");
  assert.equal(await code(setup("meta", { client_id: "old-app" }).read()), "needs_reconnect");
  const d = fakeDb({ rows: () => [row("meta")] });
  assert.equal(await code(readTrendsCredential({ db: d.db, now: () => NOW, env: { STUDIO_SECRETS_KEY: TEST_ENV.STUDIO_SECRETS_KEY } }, { app: "estio", ownerUserId: "user_1", platform: "instagram" })), "not_configured");
  assert.equal(await code(readTrendsCredential({ db: d.db, now: () => NOW, env: TEST_ENV }, { app: "estio", ownerUserId: "user_1", platform: "youtube" })), "not_configured");
});

test("an expired grant is marked and needs a reconnect", async () => {
  const s = setup("tiktok", { refresh_expires_at: iso(-1000) });
  assert.equal(await code(s.read()), "needs_reconnect");
  assert.deepEqual(s.calls.map(c => c.fn), ["platform_trends_mark_needs_reconnect"]);
  const m = setup("meta", { expires_at: iso(-1000) });
  assert.equal(await code(m.read()), "needs_reconnect");
});

test("a ciphertext under another user's context cannot be opened", async () => {
  const foreign = encryptStudioSecret("ACCESS", trendsConnectionContext("estio", "user_2", "meta", "access"), TEST_ENV);
  assert.equal(await code(setup("meta", { access_cipher: foreign }).read()), "needs_reconnect");
  const wrongPurpose = encryptStudioSecret("ACCESS", trendsConnectionContext("estio", "user_1", "meta", "refresh"), TEST_ENV);
  assert.equal(await code(setup("meta", { access_cipher: wrongPurpose }).read()), "needs_reconnect");
});

test("tiktok: an expired access token is refreshed and the new ciphertext is stored under the same version", async () => {
  const s = setup("tiktok", { expires_at: iso(-1000) }, { "POST open.tiktokapis.com/v2/oauth/token/": { access_token: "NEW_ACCESS", refresh_token: "NEW_REFRESH", open_id: "o", scope: "user.info.basic", expires_in: 86400, refresh_expires_in: 31536000 } });
  const c = await s.read("tiktok", "ver-1");
  assert.deepEqual({ token: c.accessToken, version: c.version, refreshed: c.refreshed }, { token: "NEW_ACCESS", version: "ver-1", refreshed: true });
  const call = s.calls.find(x => x.fn === "platform_trends_store_refreshed")!;
  assert.equal(call.args.p_expected_version, "ver-1");
  assert.ok(!JSON.stringify(call.args).includes("NEW_ACCESS") && !JSON.stringify(call.args).includes("NEW_REFRESH"));
  assert.ok(s.log[0].body!.includes("refresh_token=REFRESH"));
});

test("tiktok: a refresh the provider rejects marks needs_reconnect, unless another worker already stored a fresh token", async () => {
  const rejected = { "POST open.tiktokapis.com/": { error: "invalid_grant" } };
  const s = setup("tiktok", { expires_at: iso(-1000) }, rejected);
  assert.equal(await code(s.read()), "needs_reconnect");
  assert.ok(s.calls.some(c => c.fn === "platform_trends_mark_needs_reconnect"));
  const racing = setup("tiktok", { expires_at: iso(-1000) }, rejected);
  let reads = 0;
  const f = fakeFetcher(rejected);
  const d = fakeDb({ rows: () => [reads++ === 0 ? row("tiktok", { expires_at: iso(-1000) }) : row("tiktok", { access_cipher: seal("OTHER_WORKER_TOKEN", "tiktok", "access"), expires_at: iso(DAY) })], call: { platform_trends_mark_needs_reconnect: () => true } });
  const c = await readTrendsCredential({ db: d.db, fetcher: f.fetcher, now: () => NOW, env: TEST_ENV }, { app: "estio", ownerUserId: "user_1", platform: "tiktok" });
  assert.equal(c.accessToken, "OTHER_WORKER_TOKEN");
  assert.equal(d.calls.length, 0);
  void racing;
});

test("tiktok: an unreachable provider with an expired access token is a transient error, not a reconnect", async () => {
  const s = setup("tiktok", { expires_at: iso(-1000) }, { "POST open.tiktokapis.com/": failing(503) });
  assert.equal(await code(s.read()), "unavailable");
  assert.equal(s.calls.length, 0);
});

test("a refresh that finds the connection changed meanwhile is version_changed and keeps nothing", async () => {
  const s = setup("tiktok", { expires_at: iso(-1000) }, { "POST open.tiktokapis.com/": { access_token: "N", refresh_token: "R", open_id: "o", scope: "x", expires_in: 1, refresh_expires_in: 1 } }, false);
  assert.equal(await code(s.read()), "version_changed");
});

test("meta: a token close to its end is extended, and a failed extension of a still-valid token keeps working", async () => {
  const ok = setup("meta", { expires_at: iso(3 * DAY) }, { "POST graph.facebook.com/v24.0/oauth/access_token": { access_token: "EXTENDED", expires_in: 5_184_000 } });
  const c = await ok.read();
  assert.deepEqual({ t: c.accessToken, r: c.refreshed }, { t: "EXTENDED", r: true });
  assert.ok(ok.log[0].body!.includes("fb_exchange_token=ACCESS"));
  const down = setup("meta", { expires_at: iso(3 * DAY) }, { "POST graph.facebook.com/": failing(503) });
  assert.deepEqual({ t: (await down.read()).accessToken, r: (await down.read()).refreshed }, { t: "ACCESS", r: false });
  const far = setup("meta", { expires_at: iso(40 * DAY) });
  assert.equal((await far.read()).refreshed, false);
  assert.equal(far.log.length, 0);
  const refused = setup("meta", { expires_at: iso(3 * DAY) }, { "POST graph.facebook.com/": failing(400) });
  assert.equal((await refused.read()).accessToken, "ACCESS");
});
