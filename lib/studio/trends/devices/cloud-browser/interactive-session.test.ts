import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { leaseCheck } from "../../../../device-tunnel/trends-relay.testkit";
import type { RelayStatusResult } from "../../../../device-tunnel/trends-relay-client";
import { deviceFailure, type GrantView } from "../policy";
import { interactiveBrowserPlatforms } from "../switches";
import { isolatedBrowserArgs } from "./interactive-linux";
import { createInteractiveBrowserRoute } from "./interactive-route";
import { createInteractiveBrowser } from "./interactive-session";

const check = leaseCheck({ deviceKind: "mac_companion" });
const owner = { ...check.principal, sessionId: "signed-in-owner" };
const expiresAt = check.lease.expiresAt;
const signal = () => new AbortController().signal;
const version = "82267388-26c9-4c62-9ba9-485dad06c9de";
const controlId = "45b8b31e-f098-4cfb-a5fd-eb1e6daf1d29";

function fixture(options: { off?: boolean; unavailable?: boolean } = {}) {
  const claimed = leaseCheck({ deviceKind: "mac_companion" });
  claimed.lease.operation = "cloud_browser";
  claimed.grant.connectionId = "meta_instagram:estio:user-a";
  claimed.cloudConnectionVersion = version;
  claimed.cloudTargetHost = "www.instagram.com";
  claimed.cloudInteractive = true;
  const grant = {
    ...claimed.grant, operation: "cloud_browser", mine: true, connectionId: claimed.grant.connectionId,
    deviceId: claimed.lease.deviceId, deviceKind: claimed.lease.deviceKind,
  } as GrantView;
  const calls: string[] = [];
  let url = "https://www.instagram.com/p/OwnerFixture/?igsh=tracking";
  let route: RelayStatusResult = { state: "open", proxyPort: 31294, gatewayGeneration: "one", closesAt: Date.parse(expiresAt), streams: 0, bytes: 0, requests: 0 };
  let closed!: () => void;
  let attached = true;
  const inputs: unknown[] = [];
  const saved: Array<{ url: string; key: string }> = [];
  const service = createInteractiveBrowser({
    allowed: () => options.off ? [] : ["instagram"],
    connectionVersion: async () => { calls.push("version"); return version; },
    saveLink: async (_principal, link) => { saved.push(link); return true; },
    store: {
      assertGrant: async () => { calls.push("grant"); return { ok: true, data: { grant } }; },
      openLease: async () => { calls.push("lease"); return { ok: true, data: { lease: claimed.lease, reused: false } }; },
      claimCloudLease: async (_principal, claim) => {
        assert.equal(claim.interactive, true);
        calls.push("claim");
        return { ok: true, data: claimed };
      },
      relayVerify: async () => { calls.push("verify"); return { ok: true, data: claimed }; },
      stopLease: async () => { calls.push("stop"); return { ok: true, data: { lease: claimed.lease, changed: true } }; },
    },
    relay: {
      configured: true,
      async open(input) {
        assert.equal(input.deviceId, claimed.lease.deviceId);
        calls.push("open");
        return attached ? { ok: true, ...route as Extract<RelayStatusResult, { state: "open" }>, leaseId: input.leaseId,
          platform: "instagram", proxyHost: "127.0.0.1", reused: false } : { ok: false, reason: "route_closed" };
      },
      status: async () => route,
      close: async () => { calls.push("close"); return true; },
    },
    runtime: {
      configured: () => !options.unavailable,
      launch: async launch => {
        calls.push("launch");
        await launch.checkRoute();
        launch.signal.addEventListener("abort", () => calls.push("isolated-stop"), { once: true });
        return {
          closed: new Promise<void>(resolve => { closed = resolve; }),
          close: async () => { calls.push("destroy"); closed(); },
          currentUrl: async () => url,
          frame: async () => Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]),
          input: async input => { inputs.push(input); },
        };
      },
    },
  });
  const start = (viewport?: "desktop" | "phone") => service.command(owner, {
    action: "prepare", grantId: grant.id, expectedVersion: grant.version, platform: "instagram", consent: true, viewport,
  }, signal());
  const prepare = async (viewport?: "desktop" | "phone") => {
    const reply = await start(viewport);
    assert.ok(reply.ok && "state" in reply.data && reply.data.state === "prepared");
    return reply.data.handle;
  };
  return {
    service, calls, grant, inputs, saved, start, prepare,
    attach: (value: boolean) => { attached = value; },
    navigate: (value: string) => { url = value; },
    loseRoute: () => { route = { state: "closed", reason: "grant_revoked", closedAt: Date.now() }; },
  };
}

test("all independent switches default off and each explicit operator gate is required", () => {
  const env = {
    STUDIO_TRENDS_ENABLED: "1", STUDIO_TRENDS_LOCATION_IDS: owner.locationId,
    STUDIO_TRENDS_DEVICES_ENABLED: "1", STUDIO_TRENDS_DEVICES_LOCATION_IDS: owner.locationId,
    STUDIO_TRENDS_DEVICES_DEVICE_RELAY_ENABLED: "1", STUDIO_TRENDS_DEVICES_CLOUD_BROWSER_ENABLED: "1",
    STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED: "1", STUDIO_TRENDS_INTERACTIVE_BROWSER_ENABLED: "1",
    STUDIO_TRENDS_INTERACTIVE_ISOLATION_VERIFIED: "1", STUDIO_TRENDS_INTERACTIVE_BROWSER_PLATFORMS: "instagram",
  };
  assert.deepEqual(interactiveBrowserPlatforms(owner.locationId, {}), []);
  assert.deepEqual(interactiveBrowserPlatforms(owner.locationId, env), ["instagram"]);
  for (const key of Object.keys(env)) assert.deepEqual(interactiveBrowserPlatforms(owner.locationId, { ...env, [key]: "" }), [], key);
  assert.deepEqual(interactiveBrowserPlatforms("foreign-tenant", env), []);
});

test("no lease opens with the feature off or with the isolated runtime unavailable", async () => {
  for (const options of [{ off: true }, { unavailable: true }]) {
    const rig = fixture(options);
    assert.equal((await rig.start()).ok, false);
    assert.deepEqual(rig.calls, []);
  }
});

test("only the owner's signed-in session can connect, view, control, select and share", async () => {
  const rig = fixture();
  const handle = await rig.prepare();
  assert.deepEqual(rig.calls, ["grant", "version", "lease", "claim"]);
  for (const other of [{ ...owner, userId: "admin" }, { ...owner, locationId: "other" },
    { ...owner, app: "substo" as const }, { ...owner, sessionId: "different-browser" }]) {
    const result = await rig.service.command(other, { action: "connect", handle }, signal());
    assert.deepEqual(result, { ok: false, error: deviceFailure("lease_not_found") });
  }
  rig.attach(false);
  assert.equal((await rig.service.command(owner, { action: "connect", handle }, signal())).ok, false);
  assert.equal(rig.calls.includes("launch"), false);
  rig.attach(true);
  assert.equal((await rig.service.command(owner, { action: "connect", handle }, signal())).ok, true);
  const input = { type: "key" as const, key: "Enter" as const };
  assert.equal((await rig.service.command({ ...owner, sessionId: "different-browser" }, { action: "input", handle, input }, signal())).ok, false);
  assert.equal((await rig.service.command(owner, { action: "input", handle, input }, signal())).ok, true);
  assert.deepEqual(rig.inputs, [input]);
  assert.equal((await rig.service.command(owner, { action: "frame", handle }, signal())).ok, true);
  assert.equal((await rig.service.command(owner, { action: "share", handle, publicLink: true }, signal())).ok, false);
  assert.deepEqual(await rig.service.command(owner, { action: "select", handle }, signal()),
    { ok: true, data: { state: "selected", url: "https://www.instagram.com/p/OwnerFixture/" } });
  rig.navigate("https://www.instagram.com/p/DifferentPost/");
  assert.equal((await rig.service.command(owner, { action: "share", handle, publicLink: true }, signal())).ok, false);
  assert.equal(rig.saved.length, 0);
  await rig.service.command(owner, { action: "select", handle }, signal());
  assert.equal((await rig.service.command(owner, { action: "share", handle, publicLink: true }, signal())).ok, true);
  assert.equal(rig.saved[0].url, "https://www.instagram.com/p/DifferentPost/");
  await rig.service.command(owner, { action: "stop", handle }, signal());
  assert.equal(rig.calls.includes("destroy"), true);
  assert.equal((await rig.service.command(owner, { action: "frame", handle }, signal())).ok, false);
});

test("route revocation fences the active channel even with no request in flight", async () => {
  const rig = fixture();
  const handle = await rig.prepare();
  assert.equal((await rig.service.command(owner, { action: "connect", handle }, signal())).ok, true);
  rig.loseRoute();
  for (let attempt = 0; attempt < 30 && !rig.calls.includes("stop"); attempt += 1) await delay(50);
  assert.ok(rig.calls.includes("isolated-stop") && rig.calls.includes("destroy") && rig.calls.includes("stop"));
  assert.equal((await rig.service.command(owner, { action: "frame", handle }, signal())).ok, false);
});

test("phone control is viewport bounded and owner contact expiry destroys the browser", async t => {
  t.mock.timers.enable({ apis: ["Date"] });
  const rig = fixture();
  const handle = await rig.prepare("phone");
  const opened = await rig.service.command(owner, { action: "connect", handle }, signal());
  assert.ok(opened.ok && "state" in opened.data && opened.data.state === "active");
  assert.equal(opened.data.viewport, "phone");
  assert.deepEqual(await rig.service.command(owner, { action: "input", handle, input: { type: "click", x: 420, y: 200 } }, signal()),
    { ok: false, error: deviceFailure("invalid_request") });
  assert.deepEqual(rig.inputs, []);
  t.mock.timers.tick(8500);
  for (let attempt = 0; attempt < 30 && !rig.calls.includes("stop"); attempt += 1) await delay(50);
  assert.ok(rig.calls.includes("destroy") && rig.calls.includes("stop"));
  assert.equal((await rig.service.command(owner, { action: "frame", handle }, signal())).ok, false);
});

test("route requires HTTPS, same-origin authenticated control and bounded typed inputs", async () => {
  let actor = true;
  let calls = 0;
  const handler = createInteractiveBrowserRoute({
    authenticate: async () => actor ? owner : null,
    browser: { command: async () => { calls += 1; return { ok: true, data: Uint8Array.from([255, 216, 255, 217]) }; } },
  });
  const route = (command: unknown, origin = "https://estio.test", location = owner.locationId, site = "same-origin") => handler(new Request(
    origin + "/api/studio/trends/devices/cloud-browser/interactive", {
      method: "POST", body: JSON.stringify(command),
      headers: { origin, host: "estio.test", "sec-fetch-site": site, "content-type": "application/json" },
    }), location);
  const command = { action: "frame", handle: controlId };
  assert.equal((await route(command, "http://estio.test")).status, 403);
  assert.equal((await route(command, "https://estio.test", owner.locationId, "same-site")).status, 403);
  assert.equal((await route(command, "https://estio.test", "foreign")).status, 403);
  assert.equal((await route({ ...command, url: "https://outside.test" })).status, 400);
  assert.equal((await route({ ...command, action: "input", input: { type: "character", value: "x".repeat(2200) } })).status, 413);
  actor = false;
  assert.equal((await route(command)).status, 403);
  assert.equal(calls, 0);
  actor = true;
  const frame = await route(command);
  assert.equal(frame.headers.get("cache-control"), "private, no-store");
  assert.equal(frame.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(frame.headers.get("content-type"), "image/jpeg");
  assert.equal(calls, 1);
});

test("Linux launcher owns a rootless, bounded, diskless browser with one read-only socket mount", () => {
  const args = isolatedBrowserArgs("fixture", "/dev/shm/fixture", "sha256:fixture");
  for (const flag of ["--remote=false", "--pull=never", "--network=none", "--pid=private", "--userns=keep-id",
    "--read-only", "--log-driver=none", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--timeout=600"]) assert.ok(args.includes(flag));
  assert.deepEqual(args.filter(arg => arg.startsWith("type=bind")), ["type=bind,source=/dev/shm/fixture,target=/relay,ro"]);
  assert.ok(args.every(arg => !/^--(?:privileged|publish|volume|env-host)/.test(arg)));
});
