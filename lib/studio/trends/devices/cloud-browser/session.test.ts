import assert from "node:assert/strict";
import test from "node:test";
import { createCloudBrowserService } from "./session";
import { createCloudBrowserRouteHandler } from "../route-handlers";
import { createDeviceService } from "../service";
import { deviceFailure } from "../policy";
import { FakeAuthority, LEASE_ID } from "../../../../device-tunnel/trends-relay.testkit";
import type { Principal } from "../store";

const URL_WITH_TRACKING = "https://instagram.com/p/EstioFixture/?tracking=private";
const input = { leaseId: LEASE_ID, expectedVersion: 1, url: URL_WITH_TRACKING };
const principal: Principal = { app: "estio", locationId: "loc-a", userId: "user-a" };

function fixture() {
  const check = new FakeAuthority().check;
  check.lease.operation = "cloud_browser";
  check.cloudTargetHost = "www.instagram.com";
  const calls: string[] = [];
  const closesAt = Date.now() + 60_000;
  const status = { state: "open" as const, proxyPort: 31234, gatewayGeneration: "fixture-gateway", closesAt, streams: 0, bytes: 0, requests: 0 };
  const store = {
    claimCloudLease: async (owner: Principal, claim: { host: string; leaseId: string; expectedVersion: number; platform: string }) => {
      calls.push("claim");
      assert.deepEqual(claim, { host: "www.instagram.com", leaseId: LEASE_ID, expectedVersion: 1, platform: "instagram" });
      if (JSON.stringify(owner) !== JSON.stringify(principal)) return { ok: false as const, error: deviceFailure("lease_not_found") };
      return { ok: true as const, data: check };
    },
    stopLease: async (actor: Principal, command: { leaseId: string; ended?: boolean }) => {
      assert.deepEqual(actor, principal);
      assert.deepEqual(command, { leaseId: LEASE_ID, ended: true });
      calls.push("stop");
      return { ok: true as const, data: { changed: true, lease: check.lease } };
    },
  };
  const relay = {
    configured: true,
    open: async () => {
      calls.push("relay-open");
      return { ok: true as const, leaseId: LEASE_ID, proxyHost: "127.0.0.1" as const, proxyPort: status.proxyPort,
        platform: "instagram", reused: Boolean(false), closesAt, gatewayGeneration: status.gatewayGeneration };
    },
    status: async (): Promise<typeof status | { state: "closed"; reason: string; closedAt: number }> => status,
    close: async (id: string) => { assert.equal(id, LEASE_ID); calls.push("relay-close"); return true; },
  };
  const browser = { async visit(visit: { url: string; proxyPort: number; beforeNavigation(): Promise<void>; signal: AbortSignal }) {
    assert.equal(visit.url, "https://www.instagram.com/p/EstioFixture/");
    assert.equal(visit.proxyPort, status.proxyPort);
    await visit.beforeNavigation();
    calls.push("navigate");
  } };
  return { calls, check, status, store, relay, browser, permitPublicVisit: async () => { calls.push("permission"); return true; } };
}

test("an owner visit claims once, checks permission and route before navigation, and exposes status only", async () => {
  const deps = fixture();
  const result = await createCloudBrowserService(deps).visit(principal, input, new AbortController().signal);
  assert.deepEqual(result, { ok: true, data: { leaseId: LEASE_ID, state: "visited" } });
  assert.deepEqual(deps.calls, ["claim", "permission", "relay-open", "navigate", "stop", "relay-close"]);
});

test("non-owners, other Locations and other realms never open a relay", async () => {
  for (const other of [{ ...principal, userId: "location-admin" }, { ...principal, locationId: "loc-b" }, { ...principal, app: "substo" as const }]) {
    const deps = fixture();
    const result = await createCloudBrowserService(deps).visit(other, input, new AbortController().signal);
    assert.deepEqual(result, { ok: false, error: deviceFailure("lease_not_found") });
    assert.deepEqual(deps.calls, ["claim"]);
  }
});

test("unsupported targets and a missing public-read permission leave Chrome untouched", async () => {
  const deps = fixture();
  const actions = createCloudBrowserService({ ...deps, permitPublicVisit: async () => false });
  for (const url of ["https://www.instagram.com/direct/", "https://www.instagram.com/accounts/login/", "https://vm.tiktok.com/123456/", "https://127.0.0.1/"]) {
    assert.deepEqual(await actions.visit(principal, { ...input, url }, new AbortController().signal), { ok: false, error: deviceFailure("invalid_link") });
  }
  assert.deepEqual(deps.calls, []);
  assert.deepEqual(await actions.visit(principal, input, new AbortController().signal), { ok: false, error: deviceFailure("not_permitted") });
  assert.deepEqual(deps.calls, ["claim", "stop", "relay-close"]);
});

test("a reused, wrong-generation or already closed listener never gets a browser", async () => {
  const reused = fixture();
  const open = reused.relay.open;
  reused.relay.open = async () => ({ ...await open(), reused: true });
  const result = await createCloudBrowserService(reused).visit(principal, input, new AbortController().signal);
  assert.equal(result.ok, false);
  assert.ok(!reused.calls.includes("navigate"));

  const swapped = fixture();
  swapped.relay.status = async () => ({ ...swapped.status, gatewayGeneration: "changed" });
  assert.equal((await createCloudBrowserService(swapped).visit(principal, input, new AbortController().signal)).ok, false);
  assert.ok(!swapped.calls.includes("navigate"));
});

test("route loss during navigation aborts without another open or navigation", { timeout: 4_000 }, async () => {
  const deps = fixture();
  deps.browser.visit = async ({ signal, beforeNavigation }) => {
    await beforeNavigation();
    deps.calls.push("navigate");
    deps.relay.status = async () => ({ state: "closed", reason: "route_lost", closedAt: Date.now() });
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    signal.throwIfAborted();
  };
  const result = await createCloudBrowserService(deps).visit(principal, input, new AbortController().signal);
  assert.deepEqual(result, { ok: false, error: deviceFailure("device_offline") });
  assert.deepEqual(deps.calls, ["claim", "permission", "relay-open", "navigate", "stop", "relay-close"]);
});

test("an authenticated stop closes the relay after the SQL stop even when Trends is disabled", async () => {
  const deps = fixture();
  const calls: string[] = [];
  const service = createDeviceService({
    getAccess: async () => ({ access: { ...principal, locationName: "A", role: "MEMBER" }, member: true, isAdmin: false, available: false, enabled: false, settingsVersion: 1 }),
    isImpersonating: async () => false,
    store: {
      stopLease: async () => { calls.push("sql-stop"); return { ok: true, data: { changed: true, lease: deps.check.lease } }; },
      stopAll: async () => { calls.push("sql-stop-all"); return { ok: true, data: { stoppedLeases: 1 } }; },
    } as unknown as Parameters<typeof createDeviceService>[0]["store"],
    relay: {
      close: async id => { assert.equal(id, LEASE_ID); calls.push("close"); },
      recheck: async scope => { assert.deepEqual(scope, { app: principal.app, locationId: principal.locationId }); calls.push("recheck"); },
    },
  });
  assert.ok((await service.command(principal.locationId, { action: "stop_lease", leaseId: LEASE_ID })).ok);
  assert.ok((await service.command(principal.locationId, { action: "stop_all" })).ok);
  assert.deepEqual(calls, ["sql-stop", "close", "sql-stop-all", "recheck"]);
});

test("the cloud browser route rejects identity, proxy and credential input and unverified origins", async () => {
  const origin = "https://estio.co";
  const visit = createCloudBrowserRouteHandler({
    visit: async (locationId, parsed) => {
      assert.equal(locationId, "loc-a");
      assert.deepEqual(parsed, input);
      return { ok: true, data: { leaseId: LEASE_ID, state: "visited" } };
    },
  });
  const post = (body: unknown, from = origin) => visit(new Request(`${origin}/api/studio/trends/devices/cloud-browser`, {
    method: "POST", headers: { origin: from, host: "estio.co" }, body: JSON.stringify(body),
  }), "loc-a");
  for (const extra of [{ userId: "admin" }, { app: "substo" }, { locationId: "loc-b" }, { proxyPort: 5000 }, { cookies: ["x"] }]) {
    assert.equal((await post({ ...input, ...extra })).status, 400);
  }
  assert.equal((await post(input, "https://other.invalid")).status, 403);
  const response = await post(input);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { leaseId: LEASE_ID, state: "visited" });
});
