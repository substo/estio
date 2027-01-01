type SmsRelayUnlinkRepository = {
  smsRelayDevice: {
    findFirst(args: any): Promise<any>;
    updateMany(args: any): Promise<{ count: number }>;
  };
  message: { updateMany(args: any): Promise<{ count: number }> };
  smsRelayOutbox: { updateMany(args: any): Promise<{ count: number }> };
  deviceTunnelBinding: { updateMany(args: any): Promise<any> };
  deviceTunnelSessionLease: { updateMany(args: any): Promise<{ count: number }> };
  whatsAppSessionAuthPlacement: { updateMany(args: any): Promise<{ count: number }> };
  whatsAppWebBridgeSession: { updateMany(args: any): Promise<{ count: number }> };
};

export type SmsRelayUnlinkResult = {
  found: boolean;
  canceledJobs: number;
  retainedForAudit: boolean;
};

/**
 * Revokes a device without deleting tunnel bindings retained by immutable
 * WhatsApp session-auth audit events.
 */
export async function unlinkSmsRelayDevice(
  repository: SmsRelayUnlinkRepository,
  input: { deviceId: string; locationId: string; now?: Date },
): Promise<SmsRelayUnlinkResult> {
  const now = input.now || new Date();
  // Take the same row lock as bind before reading the relation. A bind that
  // won the race must be visible here, and a later one must see revocation.
  const revokedDevice = await repository.smsRelayDevice.updateMany({
    where: { id: input.deviceId, locationId: input.locationId },
    data: {
      status: "offline",
      paired: false,
      pairTokenHash: null,
      pairExpiresAt: null,
      pairAttemptCount: 0,
      deviceApiTokenHash: null,
      devicePushToken: null,
      tunnelPublicKey: null,
      tunnelCredentialVersion: { increment: 1 },
      tunnelRevokedAt: now,
      tunnelChallengeHash: null,
      tunnelChallengeExpiresAt: null,
      lastSeenAt: null,
    },
  });

  if (!revokedDevice.count) return { found: false, canceledJobs: 0, retainedForAudit: false };
  const device = await repository.smsRelayDevice.findFirst({
    where: { id: input.deviceId, locationId: input.locationId },
    select: {
      id: true, platform: true,
      tunnelBinding: { select: { id: true, sessionId: true } },
    },
  });
  if (!device) throw new Error("Missing locked device");

  const canceled = await repository.smsRelayOutbox.updateMany({
    where: {
      deviceId: device.id,
      locationId: input.locationId,
      status: { in: ["pending", "processing", "failed"] },
    },
    data: {
      status: "cancelled",
      processedAt: now,
      lockedAt: null,
      lockedBy: null,
      lastError: "Device was unlinked by an administrator.",
    },
  });

  if (device.platform === "ios" && canceled.count) {
    await repository.message.updateMany({
      where: {
        status: "pending", direction: "outbound", conversation: { locationId: input.locationId },
        smsRelayOutboxJobs: { some: {
          deviceId: device.id, locationId: input.locationId, status: "cancelled", processedAt: now,
        } },
      },
      data: { status: "failed" },
    });
  }

  if (device.tunnelBinding) {
    const revoked = await repository.deviceTunnelBinding.updateMany({
      where: { id: device.tunnelBinding.id, deviceId: device.id, locationId: input.locationId },
      data: {
        status: "revoked",
        desiredState: "disabled",
        assignmentEpoch: { increment: 1 },
        drainRequestedAt: now,
        gatewayNodeId: null,
        lastError: "Device was unlinked by an administrator.",
      },
    });
    if (!revoked.count) throw new Error("Device binding changed during unlink");
    await repository.deviceTunnelSessionLease.updateMany({
      where: { bindingId: device.tunnelBinding.id },
      data: { state: "expired", expiresAt: now },
    });
    await repository.whatsAppSessionAuthPlacement.updateMany({
      where: { bindingId: device.tunnelBinding.id },
      data: {
        state: "relink_required",
        recoveryStatus: "relink_required",
        lastErrorCode: "DEVICE_UNLINKED",
        gatewayNodeId: null,
        ownerInstanceId: null,
        leaseEpoch: 0,
        authEpoch: { increment: 1 },
        currentGeneration: 0,
        lastKnownGoodGeneration: 0,
        operationId: null,
        operationStartedAt: null,
        operationDeadlineAt: null,
        lastDetachedAt: now,
      },
    });
    await repository.whatsAppWebBridgeSession.updateMany({
      where: { id: device.tunnelBinding.sessionId, locationId: input.locationId },
      data: {
        status: "disconnected",
        egressMode: "device_tunnel",
        phone: null,
        qrCode: null,
        lastReadyAt: null,
        lastSeenAt: now,
        isDefaultOutbound: false,
        lastError: null,
      },
    });
  }

  return {
    found: true,
    canceledJobs: canceled.count,
    retainedForAudit: Boolean(device.tunnelBinding),
  };
}
