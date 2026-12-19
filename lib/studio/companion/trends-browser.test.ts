import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createTrendsDeviceApi } from "./trends-browser-api";
import { askRunningBrowser, runTrendsBrowser, runTrendsSend, startControlServer } from "./trends-browser-command";
import { CONTROL_SOCKET_FILE, PROFILE_IDENTITY_FILE, assertSafeTrendsProfile, ensureProfileIdentity, readProfileIdentitySync, trendsBrowserProfile } from "./trends-browser-profile";
import { checkSendableUrl, sendMessage, sendToTrends } from "./trends-browser-send";
import type { TrendsBrowser } from "./trends-browser-chrome";

const TOKEN = `studio_device_${"c".repeat(43)}`;
const KEY = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const YT = "https://www.youtube.com/watch?v=abcdefghijk";
const temp = () => mkdtempSync("/tmp/estio-tbt-");

// ---- Profile identity ---------------------------------------------------------------------------------------------------------

test("the profile is its own folder, away from the user's browser and the YouTube profile", () => {
  const home = "/Users/someone";
  assert.equal(trendsBrowserProfile(home, {}), "/Users/someone/Library/Application Support/Estio Studio/trends-browser");
  assert.equal(trendsBrowserProfile(home, { STUDIO_TRENDS_PROFILE: "/tmp/x" }), "/tmp/x");
  assert.ok(assertSafeTrendsProfile(trendsBrowserProfile(home, {}), { home }));
  for (const bad of [
    "/Users/someone/Library/Application Support/Google/Chrome", "/Users/someone/Library/Application Support/Google/Chrome/Default",
    "/Users/someone/Library/Application Support/Google", "/Users/someone/Library/Application Support/Chromium",
    "/Users/someone/Library/Application Support/Estio Studio/youtube-browser", "/Users/someone/Library/Application Support/Estio Studio/youtube-browser/Default",
    "/Users/someone", "/",
  ]) assert.throws(() => assertSafeTrendsProfile(bad, { home }), /unsafe_trends_profile/, bad);
});

test("the identity is random, kept across runs, and changes when the folder is replaced", async () => {
  const dir = join(temp(), "profile");
  try {
    assert.deepEqual(readProfileIdentitySync(dir), { state: "missing", id: null }, "no folder yet");
    const first = await ensureProfileIdentity(dir, { home: "/Users/x" });
    assert.match(first.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(statSync(join(dir, PROFILE_IDENTITY_FILE)).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o077, 0, "the folder is private");
    assert.deepEqual(readProfileIdentitySync(dir), { state: "ready", id: first.id });
    assert.equal((await ensureProfileIdentity(dir, { home: "/Users/x" })).id, first.id, "kept");
    // The user deletes the profile folder: missing, then a new id on the next open.
    rmSync(dir, { recursive: true });
    assert.deepEqual(readProfileIdentitySync(dir), { state: "missing", id: null });
    const second = await ensureProfileIdentity(dir, { home: "/Users/x" });
    assert.notEqual(second.id, first.id, "a new profile is a different profile");
    // A damaged file is missing, never trusted.
    writeFileSync(join(dir, PROFILE_IDENTITY_FILE), JSON.stringify({ version: 1, id: "../../etc" }));
    assert.equal(readProfileIdentitySync(dir).state, "missing");
    writeFileSync(join(dir, PROFILE_IDENTITY_FILE), "x".repeat(2000));
    assert.equal(readProfileIdentitySync(dir).state, "missing");
  } finally { rmSync(join(dir, ".."), { recursive: true, force: true }); }
});

test("a folder that is not private is refused", async () => {
  const root = temp(); const dir = join(root, "open");
  try {
    mkdirSync(dir, { mode: 0o755 });
    await assert.rejects(ensureProfileIdentity(dir, { home: "/Users/x" }), /unsafe_trends_profile/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---- The URL check and the send --------------------------------------------------------------------------------------------

test("only a public https URL without credentials may leave the Mac", () => {
  assert.deepEqual(checkSendableUrl(`${YT}#t=5`), { ok: true, url: YT });
  assert.deepEqual(checkSendableUrl("  https://www.instagram.com/p/AAAAA/ "), { ok: true, url: "https://www.instagram.com/p/AAAAA/" });
  assert.deepEqual(checkSendableUrl("https://user:secret@www.youtube.com/watch?v=abcdefghijk"), { ok: false, reason: "credentials_in_url" });
  assert.deepEqual(checkSendableUrl("https://user@www.youtube.com/watch?v=abcdefghijk"), { ok: false, reason: "credentials_in_url" });
  for (const bad of ["http://www.youtube.com/watch?v=abcdefghijk", "ftp://x.example/", "file:///etc/passwd", "javascript:alert(1)", "chrome://settings"]) {
    assert.deepEqual(checkSendableUrl(bad), { ok: false, reason: "not_https" }, bad);
  }
  for (const bad of ["", "   ", "not a url", "https://a.example/with space", "https://a.example/\u0000", 5, null, undefined, "https://a.example/" + "a".repeat(2100)]) {
    assert.deepEqual(checkSendableUrl(bad), { ok: false, reason: "invalid_url" }, String(bad).slice(0, 30));
  }
});

function recordingApi(replies: Array<unknown | Error> = []) {
  const bodies: Array<{ url: string; requestKey: string }> = [];
  const fetcher = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    const next = replies.shift();
    if (next instanceof Error) throw next;
    const status = (next as { status?: number } | undefined)?.status ?? 200;
    return Response.json((next as { body?: unknown } | undefined)?.body ?? { contenderId: KEY, created: true, state: "new" }, { status });
  }) as unknown as typeof fetch;
  return { bodies, api: createTrendsDeviceApi({ origin: "https://estio.co", token: TOKEN }, { fetcher }) };
}

test("a bad URL is refused on the Mac and never sent", async () => {
  const { api, bodies } = recordingApi();
  for (const url of ["https://user:pass@www.youtube.com/watch?v=abcdefghijk", "http://www.youtube.com/watch?v=abcdefghijk", "nope"]) {
    const result = await sendToTrends({ api }, { url });
    assert.equal(result.ok, false);
  }
  assert.equal(bodies.length, 0);
});

test("one send is one request with one URL and one key, and a retry reuses the key", async () => {
  const { api, bodies } = recordingApi([new TypeError("fetch failed"), {}]);
  const result = await sendToTrends({ api, newKey: () => KEY }, { url: `${YT}&si=abc#frag` });
  assert.deepEqual(result, { ok: true, created: true, contenderId: KEY });
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0], bodies[1], "the retry is the same request");
  assert.deepEqual(Object.keys(bodies[0]).sort(), ["requestKey", "url"], "no Location, app, account, tab list or page data");
  assert.equal(bodies[0].url.includes("#"), false, "the fragment stays on the Mac");
});

test("server answers become plain messages without the URL", async () => {
  const denied = recordingApi([{ status: 409, body: { reason: "companion_update_required", error: "x" } }]);
  const outdated = await sendToTrends({ api: denied.api }, { url: YT });
  assert.deepEqual(outdated, { ok: false, reason: "server_denied", serverReason: "companion_update_required" });
  assert.match(sendMessage(outdated), /Update the Studio companion/);
  const unsupported = await sendToTrends({ api: recordingApi([{ status: 400, body: { reason: "invalid_link", detail: { linkReason: "unsupported_platform" } } }]).api }, { url: YT });
  assert.equal(!unsupported.ok && unsupported.linkReason, "unsupported_platform");
  const down = await sendToTrends({ api: recordingApi([new Error("down"), new Error("down")]).api }, { url: YT });
  assert.deepEqual(down, { ok: false, reason: "unreachable" });
  const unauthorized = await sendToTrends({ api: recordingApi([{ status: 401, body: { reason: "unauthorized" } }]).api }, { url: YT });
  assert.equal(!unauthorized.ok && unauthorized.serverReason, "unauthorized");
  for (const result of [outdated, unsupported, down, unauthorized, { ok: true as const, created: false, contenderId: KEY }]) assert.equal(sendMessage(result).includes("youtube"), false);
  assert.match(sendMessage({ ok: true, created: false, contenderId: KEY }), /Already in Trends/);
});

test("the client never follows a redirect or accepts an unsafe origin or token", async () => {
  assert.throws(() => createTrendsDeviceApi({ origin: "http://estio.co", token: TOKEN }));
  assert.throws(() => createTrendsDeviceApi({ origin: "https://estio.co", token: "not-a-token" }));
  let seen: RequestInit | undefined;
  const api = createTrendsDeviceApi({ origin: "https://estio.co", token: TOKEN }, { fetcher: (async (_u: string, init: RequestInit) => { seen = init; return Response.json({ lease: { expiresAt: new Date(Date.now() + 60_000).toISOString() } }); }) as unknown as typeof fetch });
  assert.equal((await api.renew("lease-1", { bytes: 5, requests: 1 })).kind, "ok");
  assert.equal(seen?.redirect, "error");
  assert.deepEqual(JSON.parse(String(seen?.body)), { action: "renew", leaseId: "lease-1", bytes: 5, requests: 1 });
  assert.equal((seen?.headers as Record<string, string>).authorization, `Bearer ${TOKEN}`);
});

test("renew maps the server's answers", async () => {
  const reply = (status: number, body: unknown) => createTrendsDeviceApi({ origin: "https://estio.co", token: TOKEN }, { fetcher: (async () => Response.json(body, { status })) as unknown as typeof fetch });
  assert.deepEqual(await reply(409, { reason: "lease_stopped" }).renew("l", { bytes: 0, requests: 0 }), { kind: "denied", reason: "lease_stopped" });
  assert.deepEqual(await reply(503, {}).renew("l", { bytes: 0, requests: 0 }), { kind: "unreachable" });
  assert.deepEqual(await reply(401, { reason: "unauthorized" }).renew("l", { bytes: 0, requests: 0 }), { kind: "denied", reason: "unauthorized" });
  assert.equal((await reply(200, { lease: { expiresAt: "2026-12-18T12:00:00.000Z", stoppedAt: "2026-12-18T11:00:00.000Z" } }).renew("l", { bytes: 0, requests: 0 })).kind, "denied", "a stopped lease is not renewed");
  assert.equal((await reply(200, { nope: true }).renew("l", { bytes: 0, requests: 0 })).kind, "denied");
});

// ---- The commands ------------------------------------------------------------------------------------------------------------

test("trends-send with --url needs no browser; without it the browser must be running", async () => {
  const { api, bodies } = recordingApi();
  const lines: string[] = [];
  const direct = await runTrendsSend({ api, url: YT, print: line => lines.push(line) });
  assert.equal((direct as { ok: boolean }).ok, true);
  assert.equal(bodies.length, 1);
  const root = temp();
  try {
    const none = await runTrendsSend({ api, profileDir: join(root, "profile"), env: {}, print: line => lines.push(line) });
    assert.equal((none as { ok: boolean }).ok, false);
    assert.match(lines.at(-1)!, /Trends browser window is not open/);
    assert.equal(bodies.length, 1, "nothing was sent");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the running trends-browser answers a send request over a private socket, and removes it on exit", async () => {
  const root = temp(); const profile = join(root, "profile");
  const { api, bodies } = recordingApi();
  let resolveExit!: () => void; let closed = 0;
  const exited = new Promise<void>(resolve => { resolveExit = resolve; });
  const browser: TrendsBrowser = { exited, activeTab: async () => ({ ok: true, url: `${YT}&utm_source=share` }), close: async () => { closed++; resolveExit(); } };
  const abort = new AbortController();
  const lines: string[] = [];
  try {
    const running = runTrendsBrowser({ api, profileDir: profile, findChrome: async () => "/fake/chrome", launch: () => browser, signal: abort.signal, print: line => lines.push(line) });
    const socket = join(profile, CONTROL_SOCKET_FILE);
    for (let i = 0; i < 100; i++) { try { statSync(socket); break; } catch { await new Promise(resolve => setTimeout(resolve, 20)); } }
    assert.equal(statSync(socket).mode & 0o077, 0, "only this user can connect");
    assert.match(readFileSync(join(profile, PROFILE_IDENTITY_FILE), "utf8"), /"version":1/);
    const reply = await askRunningBrowser(socket, 5000);
    assert.deepEqual(reply, { ok: true, message: "Sent to Trends. It is in the inbox for review." });
    assert.deepEqual(bodies.map(body => Object.keys(body).sort()), [["requestKey", "url"]]);
    abort.abort(); // SIGTERM
    await running;
    assert.ok(closed >= 1, "the browser was closed");
    assert.equal(await askRunningBrowser(socket, 500), null, "the socket is gone");
    assert.equal(lines.length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the control socket accepts one request kind and ignores everything else", async () => {
  const root = temp(); const path = join(root, "c.sock");
  let handled = 0;
  const server = await startControlServer(path, async () => { handled++; return { ok: true, message: "done" }; });
  try {
    const net = await import("node:net");
    const talk = (text: string) => new Promise<string>(resolve => {
      const socket = net.createConnection(path); let out = "";
      socket.on("connect", () => socket.write(text)); socket.on("data", chunk => { out += chunk; }); socket.on("close", () => resolve(out)); socket.on("error", () => resolve(out));
    });
    assert.equal(await talk('{"action":"read_history"}\n'), "");
    assert.equal(await talk("not json\n"), "");
    assert.equal(await talk("x".repeat(1000)), "");
    assert.equal(handled, 0);
    assert.match(await talk('{"action":"send"}\n'), /"ok":true/);
    assert.equal(handled, 1);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); }
});

test("a missing Chrome is a clear error and creates no profile", async () => {
  const root = temp(); const profile = join(root, "profile");
  try {
    await assert.rejects(runTrendsBrowser({ api: recordingApi().api, profileDir: profile, findChrome: async () => null }), /trends_browser_missing/);
    assert.throws(() => statSync(profile));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
