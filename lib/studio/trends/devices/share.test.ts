import assert from "node:assert/strict";
import test from "node:test";
import { deviceFailure } from "./policy";
import { createDeviceShareRouteHandlers } from "./route-handlers";
import { createTrendsShareService } from "./share";
import type { ShareGrant, ShareLink } from "./store";
import { DEVICE_SWITCH_NAMES } from "./switches";

const KEY = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const TOKEN_HASH = "a".repeat(64);
const DEVICE = { app: "estio" as const, locationId: "loc_a", tokenHash: TOKEN_HASH };
const ON = { [DEVICE_SWITCH_NAMES.devices]: "1", [DEVICE_SWITCH_NAMES.locations]: "loc_a" };
const GRANT: ShareGrant = { grantId: "9d7c7f1e-6e0f-4b8b-8a2f-111111111111", version: 3, ownerUserId: "owner_a", locationId: "loc_a", deviceId: "d0000000-0000-4000-8000-000000000001", platforms: ["youtube", "instagram"], limitRequests: 20 };
const YT = "https://www.youtube.com/watch?v=abcdefghijk";

function harness(over: { grant?: ShareGrant | ReturnType<typeof deviceFailure>; submit?: unknown; refusal?: string; env?: Record<string, string | undefined> } = {}) {
  const calls: Record<string, unknown[]> = { shareGrant: [], shareSubmit: [], authorize: [] };
  const service = createTrendsShareService({
    env: over.env ?? ON,
    store: {
      async shareGrant(input) {
        calls.shareGrant.push(input);
        return over.grant && "status" in over.grant ? { ok: false, error: over.grant } : { ok: true, data: (over.grant as ShareGrant | undefined) ?? GRANT };
      },
      async shareSubmit(input) {
        calls.shareSubmit.push(input);
        return over.submit ? over.submit as never : { ok: true, data: { contenderId: "c0000000-0000-4000-8000-000000000001", created: true, state: "new", version: 1 } };
      },
    },
    authority: {
      async authorizeManualLink(access, url) {
        calls.authorize.push({ access, url });
        if (over.refusal) return { ok: false, reason: over.refusal } as never;
        const { parseTrendsLink } = await import("../link-intake");
        const parsed = parseTrendsLink(url);
        if (!parsed.ok) return { ok: false, reason: parsed.reason } as never;
        return { ok: true, link: parsed.link, grant: { evidenceId: "evidence-1" }, implies: { monitoring: false, media: false, score: false, processing: false } } as never;
      },
    },
  });
  return { service, calls };
}

test("a good link is validated as the grant's owner and written with the grant's Location", async () => {
  const { service, calls } = harness();
  const result = await service.share(DEVICE, { url: `${YT}&utm_source=x&si=track#t=10`, requestKey: KEY });
  assert.deepEqual(result, { ok: true, data: { contenderId: "c0000000-0000-4000-8000-000000000001", created: true, state: "new" } });
  assert.deepEqual(calls.authorize[0], { access: { app: "estio", userId: "owner_a", locationId: "loc_a" }, url: `${YT}&utm_source=x&si=track#t=10` });
  const submit = calls.shareSubmit[0] as { locationId: string; grantId: string; expectedVersion: number; link: ShareLink; requestKey: string };
  assert.equal(submit.locationId, "loc_a");
  assert.equal(submit.grantId, GRANT.grantId);
  assert.equal(submit.expectedVersion, 3);
  assert.equal(submit.requestKey, KEY);
  assert.equal(submit.link.canonicalUrl, YT, "tracking parameters and the fragment are not stored");
  assert.equal(submit.link.evidenceId, "evidence-1");
});

test("a bad link is refused before any grant is read", async () => {
  for (const [url, linkReason] of [
    ["https://user:pass@www.youtube.com/watch?v=abcdefghijk", "invalid_url"],
    ["http://www.youtube.com/watch?v=abcdefghijk", "invalid_url"],
    ["https://www.youtube.com:8443/watch?v=abcdefghijk", "invalid_url"],
    ["https://169.254.169.254/latest/meta-data", "unsupported_platform"],
    ["https://localhost/x", "unsupported_platform"],
    ["https://example.com/post", "unsupported_platform"],
    ["https://www.youtube.com/", "not_a_post_or_profile"],
    ["javascript:alert(1)", "invalid_url"],
  ] as const) {
    const { service, calls } = harness();
    const result = await service.share(DEVICE, { url, requestKey: KEY });
    assert.equal(result.ok, false, url);
    if (!result.ok) { assert.equal(result.error.code, "invalid_link"); assert.equal(result.error.detail?.linkReason, linkReason, url); }
    assert.equal(calls.shareGrant.length, 0, `${url}: no grant read`);
    assert.equal(calls.shareSubmit.length, 0);
  }
});

test("the switch is checked first, then the grant, the Location and the platform", async () => {
  const off = harness({ env: {} });
  assert.equal((await off.service.share(DEVICE, { url: YT, requestKey: KEY }) as { error: { code: string } }).error.code, "devices_disabled");
  assert.equal(off.calls.shareGrant.length, 0);
  const otherLocation = harness({ env: { ...ON, [DEVICE_SWITCH_NAMES.locations]: "loc_b" } });
  assert.equal((await otherLocation.service.share(DEVICE, { url: YT, requestKey: KEY }) as { error: { code: string } }).error.code, "devices_disabled");

  const none = harness({ grant: deviceFailure("grant_not_found") });
  const missing = await none.service.share(DEVICE, { url: YT, requestKey: KEY });
  assert.equal(!missing.ok && missing.error.code, "grant_not_found");
  assert.equal(none.calls.shareSubmit.length, 0);

  const elsewhere = harness({ grant: { ...GRANT, locationId: "loc_b" } });
  assert.equal((await elsewhere.service.share(DEVICE, { url: YT, requestKey: KEY }) as { error: { code: string } }).error.code, "grant_not_found", "a grant of another Location is never used");
  assert.equal(elsewhere.calls.authorize.length, 0);

  const platform = harness({ grant: { ...GRANT, platforms: ["instagram"] } });
  assert.equal((await platform.service.share(DEVICE, { url: YT, requestKey: KEY }) as { error: { code: string } }).error.code, "platform_not_granted");
  assert.equal(platform.calls.shareSubmit.length, 0);
});

test("a Phase 1 refusal and a store denial are returned with typed reasons", async () => {
  assert.equal((await harness({ refusal: "feature_disabled" }).service.share(DEVICE, { url: YT, requestKey: KEY }) as { error: { code: string } }).error.code, "trends_disabled");
  assert.equal((await harness({ refusal: "not_member" }).service.share(DEVICE, { url: YT, requestKey: KEY }) as { error: { code: string } }).error.code, "not_member");
  assert.equal((await harness({ refusal: "route_not_available" }).service.share(DEVICE, { url: YT, requestKey: KEY }) as { error: { code: string } }).error.code, "not_permitted");
  for (const code of ["companion_update_required", "grant_revoked", "grant_expired", "version_stale", "device_offline", "limit_reached", "device_unauthorized"] as const) {
    const { service } = harness({ submit: { ok: false, error: deviceFailure(code) } });
    const result = await service.share(DEVICE, { url: YT, requestKey: KEY });
    assert.equal(!result.ok && result.error.code, code);
  }
});

test("a thrown store error becomes unavailable", async () => {
  const service = createTrendsShareService({ env: ON, store: { shareGrant: async () => { throw new Error("db down"); }, shareSubmit: async () => { throw new Error("x"); } }, authority: { authorizeManualLink: async () => { throw new Error("x"); } } });
  const result = await service.share(DEVICE, { url: YT, requestKey: KEY });
  assert.equal(!result.ok && result.error.code, "unavailable");
});

// ---- The route handler ----------------------------------------------------------------------------------------------------

const post = (body: unknown, headers: Record<string, string> = {}) => new Request("https://estio.co/api/studio/device/trends-share", {
  method: "POST", headers: { "content-type": "application/json", authorization: "Bearer studio_device_x", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
});
function route(authenticated: boolean, result: unknown = { ok: true, data: { contenderId: "c1", created: false, state: "new" } }) {
  const seen: Array<{ device: unknown; command: unknown }> = [];
  const handlers = createDeviceShareRouteHandlers({
    authority: { authenticate: async () => authenticated ? { app: "estio", locationId: "loc_a", tokenHash: TOKEN_HASH } : null },
    service: { share: async (device, command) => { seen.push({ device, command }); return result as never; } },
  });
  return { handlers, seen };
}
const read = async (response: Response) => ({ status: response.status, cache: response.headers.get("cache-control"), body: await response.json() as Record<string, unknown> });

test("the route needs a device token and ignores a Location, app or account in the body", async () => {
  const anonymous = route(false);
  assert.equal((await read(await anonymous.handlers.share(post({ url: YT, requestKey: KEY })))).status, 401);
  assert.equal(anonymous.seen.length, 0);

  const { handlers, seen } = route(true);
  const reply = await read(await handlers.share(post({ url: YT, requestKey: KEY, locationId: "loc_victim", app: "substo", userId: "someone_else", grantId: "x" })));
  assert.equal(reply.status, 200);
  assert.equal(reply.cache, "no-store");
  assert.deepEqual(reply.body, { contenderId: "c1", created: false, state: "new" });
  assert.deepEqual(seen[0].device, { app: "estio", locationId: "loc_a", tokenHash: TOKEN_HASH }, "the Location comes from the device");
  assert.deepEqual(seen[0].command, { url: YT, requestKey: KEY }, "nothing else from the body reaches the service");
});

test("the route refuses a malformed, oversized or incomplete body", async () => {
  const { handlers, seen } = route(true);
  assert.equal((await read(await handlers.share(post("{nope")))).status, 400);
  assert.equal((await read(await handlers.share(post({ url: YT })))).status, 400, "a request key is required");
  assert.equal((await read(await handlers.share(post({ url: YT, requestKey: "not-a-uuid" })))).status, 400);
  assert.equal((await read(await handlers.share(post({ url: 5, requestKey: KEY })))).status, 400);
  assert.equal((await read(await handlers.share(post({ url: "https://www.youtube.com/watch?v=" + "a".repeat(3000), requestKey: KEY })))).status, 400);
  assert.equal((await read(await handlers.share(post({ url: YT, requestKey: KEY, pad: "x".repeat(9000) })))).status, 413);
  assert.equal(seen.length, 0);
});

test("a failure carries its reason and detail, never the URL", async () => {
  const { handlers } = route(true, { ok: false, error: deviceFailure("invalid_link", { linkReason: "unsupported_platform" }) });
  const reply = await read(await handlers.share(post({ url: YT, requestKey: KEY })));
  assert.equal(reply.status, 400);
  assert.equal(reply.body.reason, "invalid_link");
  assert.deepEqual(reply.body.detail, { linkReason: "unsupported_platform" });
  assert.equal(JSON.stringify(reply.body).includes("youtube.com"), false);
  const outdated = route(true, { ok: false, error: deviceFailure("companion_update_required") });
  const second = await read(await outdated.handlers.share(post({ url: YT, requestKey: KEY })));
  assert.equal(second.status, 409);
  assert.equal(second.body.reason, "companion_update_required");
});
