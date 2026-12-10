import assert from "node:assert/strict";
import test from "node:test";
import { ownerVideoWakeSignal, waitForOwnerVideo, wakeOwnerVideoClaim } from "./owner-video-wake";

test("an import committed during the first claim is still observed and only wakes its own app", async () => {
  const substo = ownerVideoWakeSignal("substo");
  const estio = ownerVideoWakeSignal("estio");
  wakeOwnerVideoClaim("substo");
  assert.equal(await waitForOwnerVideo(substo, new AbortController().signal), true);
  assert.equal(estio.aborted, false);
  assert.equal(ownerVideoWakeSignal("substo").aborted, false);
});

test("a disconnected device does not issue a second claim", async () => {
  const request = new AbortController();
  const waiting = waitForOwnerVideo(ownerVideoWakeSignal("estio"), request.signal);
  request.abort();
  assert.equal(await waiting, false);
});
