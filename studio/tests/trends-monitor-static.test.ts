import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createMonitorRouteHandlers } from "../../lib/studio/trends/monitor-route-handlers";
import { watchedChannelTarget } from "../../lib/studio/trends/monitor-policy";

const take = (path: string) => readFileSync(path, "utf8");
const id = "b0000000-0000-4000-8000-000000000001";
const yt = "UC" + "a".repeat(22);

test("watched account identity comes from a saved supported profile URL", () => {
  const watch = (url: string, payload: Record<string, unknown> = {}) => ({ id, title: "Channel", source_url: url, payload });
  assert.equal(watchedChannelTarget(watch(`https://www.youtube.com/channel/${yt}`), "rival_public").identity?.externalAccountId, yt);
  const imported = { channelUrl: `https://www.youtube.com/channel/${yt}`,
    importEvidence: { method: "youtube_data_api", sourceUrl: "https://www.youtube.com/@fixture" } };
  assert.equal(watchedChannelTarget(watch("https://www.youtube.com/@fixture", imported), "own_account").identity?.externalAccountId, yt);
  assert.equal(watchedChannelTarget(watch("https://www.youtube.com/@changed", imported), "own_account").identity, null);
  assert.equal(watchedChannelTarget(watch("https://www.youtube.com/@fixture", { channelId: yt }), "rival_public").identity, null);
  assert.equal(watchedChannelTarget(watch("https://youtube.com/watch?v=vid00000001", { channelId: yt }), "rival_public").identity, null);
  assert.equal(watchedChannelTarget(watch("https://facebook.com/groups/123456"), "rival_public").identity, null);
  assert.equal(watchedChannelTarget(watch("https://facebook.com/123456"), "rival_public").identity?.externalAccountId, "123456");
  assert.equal(watchedChannelTarget(watch("https://instagram.com/Fixture/"), "rival_public").identity?.externalAccountId, "fixture");
  assert.equal(watchedChannelTarget(watch("https://tiktok.com/@fixture", { openId: "untrusted" }), "own_account").identity, null);
  assert.equal(watchedChannelTarget(watch("https://tiktok.com/@fixture"), "rival_public").issue?.code, "scope_not_permitted");
});

test("monitor routes enforce same origin, bounded strict JSON and explicit consent", async () => {
  let calls = 0;
  const routes = createMonitorRouteHandlers({
    async list(locationId) { assert.equal(locationId, "active-session"); return { ok: true, data: null }; },
    async command(locationId, command) {
      calls++;
      assert.equal(locationId, "active-session");
      assert.deepEqual(command, { action: "start", monitorId: id, expectedVersion: 1, consent: true });
      return { ok: true, data: { monitorId: id, status: "active" } };
    },
  });
  const url = "https://substo.com/api/studio/trends/monitors";
  const request = (body: string, origin = "https://substo.com") => new Request(url, { method: "POST", headers: { origin }, body });
  const payload = { action: "start", monitorId: id, expectedVersion: 1, consent: true };
  for (const [body, status] of [
    [{ ...payload, consent: false }, 400], [{ ...payload, evidenceIds: ["fake"] }, 400],
    [{ ...payload, connectionVersion: id }, 400], [{ ...payload, grants: [] }, 400],
    [{ ...payload, locationId: "client", userId: "client", app: "estio" }, 400],
    [{ ...payload, trailing: "x".repeat(8300) }, 413],
  ] as const) {
    const response = await routes.command(request(JSON.stringify(body)), "active-session");
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal((await routes.command(request(JSON.stringify(payload), "https://cross-origin.invalid"), "active-session")).status, 403);
  assert.equal(calls, 0);
  assert.equal((await routes.command(request(JSON.stringify(payload)), "active-session")).status, 200);
  assert.equal(calls, 1);
  assert.equal((await routes.list(new Request(url), "active-session")).headers.get("cache-control"), "no-store");
});

test("production entry points use tenant guards, default authority and the existing sharing service", () => {
  const route = take("app/api/studio/trends/monitors/route.ts");
  assert.match(route, /export const GET = withStudioRoute/);
  assert.match(route, /export const POST = withStudioRoute/);
  assert.equal((route.match(/studioRouteParams\(params, request\)/g) ?? []).length, 2);
  const adapter = take("lib/studio/trends/monitors.ts");
  assert.match(adapter, /import "server-only"/);
  assert.match(adapter, /defaultTrendsAuthority\(\)/);
  assert.match(adapter, /createConnectionsService/);
  const sources = [adapter, take("lib/studio/trends/monitor-service.ts"), route].join("\n");
  assert.doesNotMatch(sources, /importStudioLibrary|studio_save_record|enqueueDiscoveredVideos|studio_finish_youtube_discovery|captureLibrary|resolveMonitorCredentials|readProfileYoutubeAccess|\bfetch\(/);
});
