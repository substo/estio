import assert from "node:assert/strict";
import test from "node:test";
import { unlinkSmsRelayDevice } from "./unlink-device";

function repository(device: any) {
  const calls: Array<[string, any]> = [];
  const method = (name: string, result: any) => async (args: any) => {
    calls.push([name, args]);
    return result;
  };
  return {
    calls,
    repo: {
      smsRelayDevice: {
        findFirst: method("device.findFirst", device),
        updateMany: method("device.revoke", { count: device ? 1 : 0 }),
      },
      message: { updateMany: method("message.updateMany", { count: 1 }) },
      smsRelayOutbox: { updateMany: method("outbox.updateMany", { count: 3 }) },
      deviceTunnelBinding: { updateMany: method("binding.update", { count: 1 }) },
      deviceTunnelSessionLease: { updateMany: method("lease.updateMany", { count: 1 }) },
      whatsAppSessionAuthPlacement: { updateMany: method("placement.updateMany", { count: 1 }) },
      whatsAppWebBridgeSession: { updateMany: method("session.updateMany", { count: 1 }) },
    },
  };
}

test("revokes an audited tunnel device without deleting retained history", async () => {
  const harness = repository({ id: "device-1", tunnelBinding: { id: "binding-1", sessionId: "session-1" } });
  const now = new Date("2026-08-02T08:00:00.000Z");
  const result = await unlinkSmsRelayDevice(harness.repo, {
    deviceId: "device-1",
    locationId: "location-1",
    now,
  });

  assert.deepEqual(result, { found: true, canceledJobs: 3, retainedForAudit: true });
  assert.deepEqual(harness.calls.map(([name]) => name), [
    "device.revoke",
    "device.findFirst",
    "outbox.updateMany",
    "binding.update",
    "lease.updateMany",
    "placement.updateMany",
    "session.updateMany",
  ]);
  const binding = harness.calls.find(([name]) => name === "binding.update")?.[1];
  assert.equal(binding.data.status, "revoked");
  assert.equal(binding.data.desiredState, "disabled");
  const device = harness.calls.find(([name]) => name === "device.revoke")?.[1];
  assert.equal(device.data.paired, false);
  assert.equal(device.data.deviceApiTokenHash, null);
  assert.equal(device.data.tunnelRevokedAt, now);
  const placement = harness.calls.find(([name]) => name === "placement.updateMany")?.[1];
  assert.equal(placement.data.state, "relink_required");
  assert.equal(placement.data.recoveryStatus, "relink_required");
  const session = harness.calls.find(([name]) => name === "session.updateMany")?.[1];
  assert.equal(session.data.status, "disconnected");
  assert.equal(session.data.egressMode, "device_tunnel");
  assert.equal(session.data.phone, null);
  assert.equal(session.data.isDefaultOutbound, false);
  assert.equal(harness.calls.some(([name]) => name.includes("delete")), false);
});

test("a foreign or missing device performs no mutation", async () => {
  const harness = repository(null);
  const result = await unlinkSmsRelayDevice(harness.repo, {
    deviceId: "foreign-device",
    locationId: "location-1",
  });
  assert.deepEqual(result, { found: false, canceledJobs: 0, retainedForAudit: false });
  assert.deepEqual(harness.calls.map(([name]) => name), ["device.revoke"]);
  assert.deepEqual(harness.calls[0][1].where, { id: "foreign-device", locationId: "location-1" });
});

test("unpairing an iPhone closes only pending messages cancelled by this unlink", async () => {
  const harness = repository({ id: "phone", platform: "ios", tunnelBinding: null });
  const now = new Date();
  await unlinkSmsRelayDevice(harness.repo, { locationId: "test", deviceId: "phone", now });
  const update = harness.calls.find(([key]) => key === "message.updateMany")?.[1];
  assert.equal(update.data.status, "failed");
  assert.equal(update.where.status, "pending");
  assert.deepEqual(update.where.smsRelayOutboxJobs.some,
    { deviceId: "phone", locationId: "test", status: "cancelled", processedAt: now });
});
