import assert from "node:assert/strict";
import { mock, test } from "node:test";

test("renewal requires an active Location and the caller's own account before any write", async () => {
  const locationId = "video-allowance-fixture";
  let location: string | null = null;
  let ownsAccount = false;
  const calls: unknown[] = [];
  mock.module("server-only", {});
  mock.module(new URL("../../lib/db.ts", import.meta.url).href, {
    namedExports: { prisma: {} },
  });
  mock.module(new URL("../../lib/auth/tenant-context.ts", import.meta.url).href, {
    namedExports: { resolveTenantContext: async () => location ? { locationId: location } : null },
  });
  mock.module(new URL("../../lib/platform/profile.ts", import.meta.url).href, {
    namedExports: { getPlatformProfile: async () => ownsAccount ? { brand: "substo", userId: "requester" } : null },
  });
  mock.module(new URL("../../lib/studio/access.ts", import.meta.url).href, {
    namedExports: { getStudioAccess: async () => ({ app: "substo", userId: "requester", locationId }) },
  });
  mock.module(new URL("../../lib/studio/studio-db.ts", import.meta.url).href, {
    namedExports: { studioDb: { call: async (...args: unknown[]) => { calls.push(args); return { paidMicros: 0 }; } } },
  });
  const { renewVideoAllowance } = await import("../../app/(main)/studio/_components/video-destination-actions");
  const source = "2eb8e85e-e7ad-4a81-ac33-34dd4558248a";
  const binding = "b5eb0385-2559-402e-aabe-dc6f52a25012";
  const request = "1b1a6f52-5ae9-42ee-8405-e5abf91f6dd8";
  const renew = () => renewVideoAllowance(locationId, source, binding, "b".repeat(64), request);

  assert.equal((await renew()).ok, false);
  location = "different-location";
  assert.equal((await renew()).ok, false);
  location = locationId;
  assert.equal((await renew()).ok, false);
  assert.deepEqual(calls, []);

  ownsAccount = true;
  assert.deepEqual(await renew(), { ok: true, data: { paidMicros: 0 } });
  assert.deepEqual(calls, [["studio_authorize_video_allowance", {
    p_location: locationId, p_app: "substo", p_actor: "requester", p_source: source,
    p_binding: binding, p_version: "b".repeat(64), p_request: request,
  }]]);
});
