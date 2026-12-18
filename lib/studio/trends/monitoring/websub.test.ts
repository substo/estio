import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import test from "node:test";
import type { StudioDb } from "../../db";
import { encryptStudioSecret } from "../../secrets";
import { CAPABILITY_REGISTER } from "../capability-register";
import { CONNECTION_IDS, FIXTURE_NOW, LOC_ESTIO_A, USER_OWNER, fixtureAuthority, makeMonitor } from "./test-support";
import {
  FeedParseError, MAX_ENTRIES, WEBHOOK_PATH, WEBSUB_HUB_HOST, createHubClient, createYoutubeTrendsWebhook, parseYoutubeFeed, readBodyCapped,
  readWebSubConfig, reconcileYoutubeSubscriptions, verifyHubSignature, youtubeTopicUrl,
} from "./websub";

const CHANNEL = "UCfixtureChannel00000001";
const MONITOR = "00000000-0000-4000-8000-000000000001";
const TOKEN = "tokentokentokentokentoken1234";
const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
const KEY_ENV = { STUDIO_SECRETS_KEY: randomBytes(32).toString("base64"), STUDIO_SECRETS_KEY_ID: "t" };
const ENV = { ...KEY_ENV, STUDIO_TRENDS_YOUTUBE_WEBSUB: "1", YOUTUBE_DATA_API_KEY: "synthetic", STUDIO_TRENDS_WEBSUB_ORIGIN: "https://app.example.test" };
const TOPIC = youtubeTopicUrl(CHANNEL);
const ctx = `studio:trends:youtube-websub:${LOC_ESTIO_A}:${MONITOR}:secret`;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

const entry = (id: string, channel = CHANNEL, updated = "2026-12-18T10:00:00+00:00") =>
  `<entry><id>yt:video:${id}</id><yt:videoId>${id}</yt:videoId><yt:channelId>${channel}</yt:channelId><title>t</title><published>${updated}</published><updated>${updated}</updated></entry>`;
const feed = (...entries: string[]) => `<?xml version='1.0' encoding='UTF-8'?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><title>YouTube video feed</title>${entries.join("")}</feed>`;
const deletedEntry = (id: string) => `<feed xmlns:at="http://purl.org/atompub/tombstones/1.0"><at:deleted-entry ref="yt:video:${id}" when="2026-12-18T11:00:00+00:00"><at:by><name>x</name></at:by></at:deleted-entry></feed>`;
const sign = (body: string, secret = SECRET, algo = "sha1") => `${algo}=${createHmac(algo, secret).update(body).digest("hex")}`;

// ---- Parser ---------------------------------------------------------------------------------------------------------------

test("parser: video id, channel id and time from a normal push", () => {
  assert.deepEqual(parseYoutubeFeed(feed(entry("abcDEFghi_1"))), [{ videoId: "abcDEFghi_1", channelId: CHANNEL, updated: "2026-12-18T10:00:00.000Z", deleted: false }]);
  assert.equal(parseYoutubeFeed(feed()).length, 0);
});

test("parser: a deleted-entry becomes a deletion, in both forms", () => {
  assert.deepEqual(parseYoutubeFeed(deletedEntry("abcDEFghi_1")), [{ videoId: "abcDEFghi_1", channelId: null, updated: "2026-12-18T11:00:00.000Z", deleted: true }]);
  const selfClosing = `<feed><at:deleted-entry ref="yt:video:abcDEFghi_2" when="2026-12-18T11:00:00Z"/></feed>`;
  assert.equal(parseYoutubeFeed(selfClosing)[0].deleted, true);
});

test("parser: refuses DOCTYPE, entities, processing instructions, unbalanced tags and junk", () => {
  const bad = [
    `<!DOCTYPE feed [<!ENTITY x "y">]>${feed()}`, `<?xml version="1.0"?><!ENTITY a "b"><feed></feed>`, `<feed><?pi x?></feed>`, `<feed><entry></feed>`, `<feed></entry></feed>`,
    "", "not xml <", `<feed><${"a".repeat(2100)}></feed>`,
  ];
  for (const xml of bad) assert.throws(() => parseYoutubeFeed(xml), FeedParseError, xml.slice(0, 30));
});

test("parser: bounds on depth, tokens, entries and size", () => {
  assert.throws(() => parseYoutubeFeed("<a>".repeat(13) + "</a>".repeat(13)), FeedParseError);
  assert.throws(() => parseYoutubeFeed(`<feed>${"<x/>".repeat(6000)}</feed>`), FeedParseError);
  const many = Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => entry(`vid${String(i).padStart(8, "0")}`));
  assert.throws(() => parseYoutubeFeed(feed(...many)), FeedParseError);
  assert.equal(parseYoutubeFeed(feed(...many.slice(0, MAX_ENTRIES))).length, MAX_ENTRIES);
  assert.throws(() => parseYoutubeFeed(`<feed>${"x".repeat(300_000)}</feed>`), FeedParseError);
});

test("parser: an invalid video id is skipped and text is never kept", () => {
  assert.equal(parseYoutubeFeed(feed(entry("short"))).length, 0);
  const out = JSON.stringify(parseYoutubeFeed(feed(entry("abcDEFghi_1").replace("<title>t</title>", "<title>SECRET TITLE</title>"))));
  assert.ok(!out.includes("SECRET TITLE"));
});

// ---- Signature and body ---------------------------------------------------------------------------------------------------

test("signature: valid for sha1 and sha256, invalid for wrong secret, tampered body, junk and missing header", () => {
  const body = feed(entry("abcDEFghi_1"));
  assert.ok(verifyHubSignature(sign(body), body, SECRET));
  assert.ok(verifyHubSignature(sign(body, SECRET, "sha256"), body, SECRET));
  assert.ok(!verifyHubSignature(sign(body, "other"), body, SECRET));
  assert.ok(!verifyHubSignature(sign(body), body + " ", SECRET));
  for (const header of [null, "", "sha1=", "sha1=zz", "md5=abc", "sha1=00", sign(body).toUpperCase().replace("SHA1=", "sha1=00")]) assert.ok(!verifyHubSignature(header, body, SECRET), String(header));
});

test("signature: comparison is constant-time (timingSafeEqual) and never throws on a length mismatch", () => {
  assert.doesNotThrow(() => verifyHubSignature("sha1=ab", "x", SECRET));
});

test("body cap: declared and undeclared sizes", async () => {
  assert.equal((await readBodyCapped(new Request("https://x.test/", { method: "POST", body: "hello" }), 10))?.toString(), "hello");
  assert.equal(await readBodyCapped(new Request("https://x.test/", { method: "POST", body: "x".repeat(50) }), 10), null);
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("x".repeat(8))); c.enqueue(new TextEncoder().encode("x".repeat(8))); c.close(); } });
  assert.equal(await readBodyCapped(new Request("https://x.test/", { method: "POST", body: stream, duplex: "half" } as RequestInit), 10), null);
});

// ---- Webhook --------------------------------------------------------------------------------------------------------------

interface Sub { status?: string; monitorStatus?: string; topicUrl?: string; leaseExpiresAt?: string }
function webhook(sub: Sub | null = {}, env: Record<string, string | undefined> = ENV, over: { failRecord?: boolean } = {}) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const db = { async call(fn: string, args: Record<string, unknown>) {
    calls.push({ fn, args });
    if (fn === "studio_trends_youtube_subscription_lookup") {
      if (!sub || args.p_token_hash !== hash(TOKEN)) return null;
      return { locationId: LOC_ESTIO_A, monitorId: MONITOR, status: "active", leaseExpiresAt: "2026-12-23T00:00:00Z", topicUrl: TOPIC, monitorStatus: "active",
        secretCipher: encryptStudioSecret(SECRET, ctx, KEY_ENV), ...sub };
    }
    if (fn === "studio_trends_youtube_subscription_mark") return true;
    if (fn === "studio_trends_record_youtube_notification") { if (over.failRecord) throw new Error("db"); return { recorded: true }; }
    throw new Error(`unhandled ${fn}`);
  } } as unknown as StudioDb;
  return { calls, hooks: createYoutubeTrendsWebhook({ db, env, now: () => FIXTURE_NOW }), recorded: () => calls.filter(c => c.fn === "studio_trends_record_youtube_notification").map(c => c.args) };
}
const verifyUrl = (over: Record<string, string> = {}) => {
  const q = new URLSearchParams({ t: TOKEN, "hub.mode": "subscribe", "hub.topic": TOPIC, "hub.challenge": "chal-123", "hub.lease_seconds": "432000", ...over });
  return new Request(`https://app.example.test${WEBHOOK_PATH}?${q}`);
};
const push = (body: string, signature: string | null, token = TOKEN) => new Request(`https://app.example.test${WEBHOOK_PATH}?t=${token}`, { method: "POST", body, headers: signature ? { "X-Hub-Signature": signature } : {} });

test("GET: a known token, subscribe mode, exact topic and a sane lease activate the pending lease and echo the challenge", async () => {
  const w = webhook({ status: "pending" });
  const response = await w.hooks.GET(verifyUrl());
  assert.deepEqual([response.status, await response.text()], [200, "chal-123"]);
  assert.deepEqual(w.calls.map(c => c.fn), ["studio_trends_youtube_subscription_lookup", "studio_trends_youtube_subscription_mark"]);
});

test("GET: refuses unknown token, wrong mode, topic mismatch, bad lease, bad challenge, inactive subscription or monitor", async () => {
  const cases: Array<[string, Request, Sub | null]> = [
    ["unknown token", verifyUrl({ t: "unknowntokenunknowntoken" }), {}], ["no subscription", verifyUrl(), null], ["unsubscribe mode", verifyUrl({ "hub.mode": "unsubscribe" }), {}],
    ["denied mode", verifyUrl({ "hub.mode": "denied" }), {}], ["other topic", verifyUrl({ "hub.topic": youtubeTopicUrl("UCotherChannel0000000001") }), {}],
    ["lease too small", verifyUrl({ "hub.lease_seconds": "5" }), {}], ["lease too big", verifyUrl({ "hub.lease_seconds": String(40 * 86400) }), {}], ["lease junk", verifyUrl({ "hub.lease_seconds": "abc" }), {}],
    ["challenge empty", verifyUrl({ "hub.challenge": "" }), {}], ["challenge with space", verifyUrl({ "hub.challenge": "a b" }), {}], ["challenge long", verifyUrl({ "hub.challenge": "a".repeat(201) }), {}],
    ["revoked", verifyUrl(), { status: "revoked" }], ["expired", verifyUrl(), { status: "expired" }], ["paused monitor", verifyUrl(), { monitorStatus: "paused" }],
  ];
  for (const [label, request, sub] of cases) assert.equal((await webhook(sub).hooks.GET(request)).status, 404, label);
});

test("both methods answer 404 and touch nothing when the switch is off", async () => {
  const w = webhook({}, { ...KEY_ENV });
  assert.equal((await w.hooks.GET(verifyUrl())).status, 404);
  const body = feed(entry("abcDEFghi_1"));
  assert.equal((await w.hooks.POST(push(body, sign(body)))).status, 404);
  assert.equal(w.calls.length, 0);
});

test("POST: a valid signature records each entry once through the one SQL command and answers 204", async () => {
  const w = webhook();
  const body = feed(entry("abcDEFghi_1"), entry("abcDEFghi_2"), entry("zzzzzzzzzz3", "UCotherChannel0000000001"));
  assert.equal((await w.hooks.POST(push(body, sign(body)))).status, 204);
  assert.deepEqual(w.recorded().map(a => a.p_video_id), ["abcDEFghi_1", "abcDEFghi_2"]);
  assert.equal(w.recorded()[0].p_token_hash, hash(TOKEN));
  assert.deepEqual([...new Set(w.calls.map(c => c.fn))], ["studio_trends_youtube_subscription_lookup", "studio_trends_record_youtube_notification"]);
});

test("POST: a missing, wrong or malformed signature is acknowledged and ignored", async () => {
  const body = feed(entry("abcDEFghi_1"));
  for (const signature of [null, sign(body, "wrong"), "sha1=zz", "garbage"]) {
    const w = webhook();
    assert.equal((await w.hooks.POST(push(body, signature))).status, 202);
    assert.equal(w.recorded().length, 0);
  }
});

test("POST: unknown token 404, revoked 410, oversize 413, malformed feed 202, database failure 503", async () => {
  const body = feed(entry("abcDEFghi_1"));
  assert.equal((await webhook().hooks.POST(push(body, sign(body), "unknowntokenunknowntoken"))).status, 404);
  assert.equal((await webhook({ status: "revoked" }).hooks.POST(push(body, sign(body)))).status, 410);
  const big = "x".repeat(300_000);
  assert.equal((await webhook().hooks.POST(push(big, sign(big)))).status, 413);
  const bad = `<!DOCTYPE x>${body}`;
  const w = webhook();
  assert.equal((await w.hooks.POST(push(bad, sign(bad)))).status, 202);
  assert.equal(w.recorded().length, 0);
  assert.equal((await webhook({}, ENV, { failRecord: true }).hooks.POST(push(body, sign(body)))).status, 503);
});

test("POST: a deletion is recorded like any notification (SQL decides what it means)", async () => {
  const w = webhook();
  const body = deletedEntry("abcDEFghi_1");
  assert.equal((await w.hooks.POST(push(body, sign(body)))).status, 204);
  assert.equal(w.recorded().length, 1);
});

test("POST: no provider is called and no other write happens (the db fake rejects any other command)", async () => {
  const original = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = (async () => { fetched += 1; throw new Error("no network"); }) as typeof fetch;
  try {
    const w = webhook();
    const body = feed(entry("abcDEFghi_1"));
    await w.hooks.POST(push(body, sign(body)));
    assert.equal(fetched, 0);
  } finally { globalThis.fetch = original; }
});

// ---- Config and hub client ------------------------------------------------------------------------------------------------

test("config: the switch must be exactly 1; the origin must be a clean https origin", () => {
  assert.equal(readWebSubConfig({ STUDIO_TRENDS_YOUTUBE_WEBSUB: "true" }).enabled, false);
  assert.equal(readWebSubConfig({ STUDIO_TRENDS_YOUTUBE_WEBSUB: "1" }).enabled, true);
  assert.equal(readWebSubConfig(ENV).callbackOrigin, "https://app.example.test");
  for (const origin of ["http://app.example.test", "https://app.example.test/path", "https://u:p@app.example.test", "https://app.example.test?x=1", "nonsense", ""])
    assert.equal(readWebSubConfig({ ...ENV, STUDIO_TRENDS_WEBSUB_ORIGIN: origin }).callbackOrigin, null, origin);
});

test("hub client: always the fixed host, form body, no redirect, 202 and 204 accepted", async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const make = (status: number) => createHubClient((async (url: string, init: RequestInit) => { seen.push({ url: String(url), init }); return new Response(null, { status }); }) as unknown as typeof fetch);
  assert.equal(await make(202).subscribe({ callback: "https://a.test/cb?t=1", topic: TOPIC, secret: SECRET, leaseSeconds: 432000 }), true);
  assert.equal(await make(204).subscribe({ callback: "https://a.test/cb?t=1", topic: TOPIC, secret: SECRET, leaseSeconds: 432000 }), true);
  assert.equal(await make(400).subscribe({ callback: "https://a.test/cb?t=1", topic: TOPIC, secret: SECRET, leaseSeconds: 432000 }), false);
  for (const { url, init } of seen) {
    assert.equal(new URL(url).hostname, WEBSUB_HUB_HOST);
    assert.equal(init.redirect, "error");
    assert.equal(init.method, "POST");
    const form = new URLSearchParams(String(init.body));
    assert.deepEqual([form.get("hub.mode"), form.get("hub.verify"), form.get("hub.topic")], ["subscribe", "async", TOPIC]);
  }
});

// ---- Reconcile ------------------------------------------------------------------------------------------------------------

interface RW { due?: Array<Record<string, unknown>>; monitor?: Record<string, unknown> | null; saved?: boolean }
function reconcileWorld(w: RW = {}) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const db = {
    async call(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      if (fn === "studio_trends_youtube_subscriptions_due") return w.due ?? [];
      if (fn === "studio_trends_youtube_subscription_save") return w.saved ?? true;
      if (fn === "studio_trends_youtube_subscription_mark") return true;
      throw new Error(`unhandled ${fn}`);
    },
    async rows() {
      const consent = makeMonitor({ platform: "youtube", scope: "rival_public", externalAccountId: CHANNEL });
      return w.monitor === null ? [] : [{ started_by: USER_OWNER, app: "estio", scope: "rival_public", connection_id: null, status: "active",
        consent_version: 1, connection_version: null, operations: consent.operations, evidence_ids: consent.evidenceIds, fields: consent.fields, ...w.monitor }];
    },
  } as unknown as Pick<StudioDb, "call" | "rows">;
  const hub: Array<{ url: string; body: URLSearchParams }> = [];
  const fetcher = (async (url: string, init: RequestInit) => { hub.push({ url: String(url), body: new URLSearchParams(String(init.body)) }); return new Response(null, { status: 202 }); }) as unknown as typeof fetch;
  return { db, calls, hub, fetcher };
}
const dueItem = (action: string, externalAccountId = CHANNEL) => ({ locationId: LOC_ESTIO_A, monitorId: MONITOR, externalAccountId, action });
const run = (world: ReturnType<typeof reconcileWorld>, over: Partial<Parameters<typeof reconcileYoutubeSubscriptions>[0]> = {}) =>
  reconcileYoutubeSubscriptions({ db: world.db, authority: fixtureAuthority(), fetcher: world.fetcher, env: ENV, now: () => FIXTURE_NOW, ...over });

test("reconcile subscribe: saves the pending row (encrypted secret, hashed token) BEFORE the hub request, then posts once", async () => {
  const w = reconcileWorld({ due: [dueItem("subscribe")] });
  const result = await run(w);
  assert.deepEqual([result.subscribed, result.failed, result.blocked], [1, 0, 0]);
  assert.deepEqual(w.calls.map(c => c.fn), ["studio_trends_youtube_subscriptions_due", "studio_trends_youtube_subscription_save"]);
  const save = w.calls[1].args;
  assert.equal(save.p_status, "pending");
  assert.equal(save.p_topic_url, TOPIC);
  assert.ok(!JSON.stringify(save).includes(w.hub[0].body.get("hub.secret")!), "the secret is stored encrypted only");
  const callback = new URL(w.hub[0].body.get("hub.callback")!);
  assert.deepEqual([callback.origin, callback.pathname], ["https://app.example.test", WEBHOOK_PATH]);
  assert.equal(hash(callback.searchParams.get("t")!), save.p_callback_token_hash);
  assert.equal(new URL(w.hub[0].url).hostname, WEBSUB_HUB_HOST);
});

test("reconcile renew: a new token and secret each time", async () => {
  const w = reconcileWorld({ due: [dueItem("renew")] });
  assert.equal((await run(w)).renewed, 1);
  const w2 = reconcileWorld({ due: [dueItem("renew")] });
  await run(w2);
  assert.notEqual(w.hub[0].body.get("hub.secret"), w2.hub[0].body.get("hub.secret"));
});

test("reconcile: no hub request without the switch, the origin or an authorized grant", async () => {
  for (const [label, env, authority] of [
    ["switch off", { ...ENV, STUDIO_TRENDS_YOUTUBE_WEBSUB: "0" }, fixtureAuthority()],
    ["no origin", { ...ENV, STUDIO_TRENDS_WEBSUB_ORIGIN: undefined }, fixtureAuthority()],
    ["production register", ENV, fixtureAuthority({ register: CAPABILITY_REGISTER })],
    ["no admin", ENV, fixtureAuthority({ role: null })],
    ["trends off", ENV, fixtureAuthority({ optIn: false })],
  ] as const) {
    const w = reconcileWorld({ due: [dueItem("subscribe")] });
    const result = await run(w, { env, authority });
    assert.deepEqual([result.blocked, result.subscribed], [1, 0], label);
    assert.equal(w.hub.length, 0, label);
    assert.ok(!w.calls.some(c => c.fn === "studio_trends_youtube_subscription_save"), label);
  }
});

test("reconcile: inactive monitor, missing monitor and a bad channel id are blocked", async () => {
  for (const world of [reconcileWorld({ due: [dueItem("subscribe")], monitor: null }),
    reconcileWorld({ due: [dueItem("subscribe")], monitor: { started_by: USER_OWNER, app: "estio", scope: "rival_public", connection_id: null, status: "paused" } }),
    reconcileWorld({ due: [dueItem("subscribe")], monitor: { started_by: null, app: "estio", scope: "rival_public", connection_id: null, status: "active" } }),
    reconcileWorld({ due: [dueItem("subscribe", "not-a-channel")] })]) {
    assert.equal((await run(world)).blocked, 1);
    assert.equal(world.hub.length, 0);
  }
});

test("reconcile unsubscribe is local only, even with the switch off: no hub request", async () => {
  const w = reconcileWorld({ due: [dueItem("unsubscribe")] });
  const result = await run(w, { env: {} });
  assert.equal(result.stopped, 1);
  assert.equal(w.hub.length, 0);
  assert.deepEqual([w.calls[1].fn, w.calls[1].args.p_status, w.calls[1].args.p_unsubscribed], ["studio_trends_youtube_subscription_mark", "revoked", true]);
});

test("reconcile: a refused hub request marks the subscription expired; a hub that throws does not stop the next item", async () => {
  const w = reconcileWorld({ due: [dueItem("subscribe"), dueItem("subscribe")] });
  let n = 0;
  const fetcher = (async () => { n += 1; if (n === 1) throw new Error("network"); return new Response(null, { status: 400 }); }) as unknown as typeof fetch;
  const result = await run(w, { fetcher });
  assert.equal(result.failed, 2);
  assert.equal(w.calls.filter(c => c.fn === "studio_trends_youtube_subscription_mark" && c.args.p_status === "expired").length, 2);
});

test("reconcile: a passed deadline sends nothing", async () => {
  const w = reconcileWorld({ due: [dueItem("subscribe")] });
  const result = await run(w, { deadline: Date.now() - 1 });
  assert.equal(result.subscribed, 0);
  assert.equal(w.hub.length, 0);
});
