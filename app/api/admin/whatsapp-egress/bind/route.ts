import { randomUUID } from "node:crypto";
import { authorizedScope, stoComputers } from "@/lib/device-tunnel/sto-policy";
import { allowedRelayDevice } from "@/lib/sms-relay/realm";
import { canBindWhatsApp, requiresIPhoneGatewayScope } from "@/lib/sms-relay/egress";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import db from "@/lib/db";
import { getLocationContext } from "@/lib/auth/location-context";
import { buildWhatsAppWebBridgeSessionId, stopWhatsAppWebBridgeSession } from "@/lib/whatsapp/web-bridge";
import { assignDeviceTunnelBindingToGateway } from "@/lib/device-tunnel/assignment";
import { resolveDeviceTunnelCanary } from "@/lib/device-tunnel/canary-control";
import { redactOperationalIdentifier } from "@/lib/device-tunnel/operational-redaction";
import { verifyUserIsLocationAdmin } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

const clearOrder = { stoPolicyId: null, stoAdminId: null, stoComputerId: null, stoEpoch: null,
    stoRoute: null, stoMobileOnline: false };

// Compare the binding and policy the administrator actually saw. A stale
// Settings tab must not enable server egress on a newly paired phone.
export async function PUT(req: NextRequest) {
    const { userId, actor } = await auth();
    if (!userId || actor) return NextResponse.json({ error: "Direct administrator access required." }, { status: 403 });
    const location = await getLocationContext();
    if (!location || !await verifyUserIsLocationAdmin(userId, location.id)) {
        return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    }
    const input = await req.json().catch(() => null);
    if (!input || typeof input.automatic !== "boolean" || typeof input.deviceId !== "string" ||
        !Number.isSafeInteger(input.epoch) || typeof input.bindingId !== "string" ||
        !(input.policy === null || typeof input.policy === "string") ||
        !(input.computer === null || typeof input.computer === "string") ||
        (input.automatic && input.allowServer !== true)) {
        return NextResponse.json({ error: "Check the routing choices." }, { status: 400 });
    }
    const where = { id: input.bindingId, deviceId: input.deviceId, locationId: location.id,
        desiredState: "active", status: { not: "revoked" }, assignmentEpoch: input.epoch, stoPolicyId: input.policy,
        session: { locationId: location.id, egressMode: "device_tunnel" } };
    const binding = await (db as any).deviceTunnelBinding.findFirst({ where, include: { device: true } });
    if (!binding || (input.automatic && (!authorizedScope(binding) || !canBindWhatsApp(binding.device) ||
        binding.device.locationId !== location.id || !allowedRelayDevice(location.authRealm, binding.device)))) {
        return NextResponse.json({ error: "Check the assignment and refresh Devices." }, { status: 409 });
    }
    if (input.automatic && input.computer !== null &&
        !(await stoComputers(db, location.id, userId)).some(mac => mac.id === input.computer)) {
        return NextResponse.json({ error: "Choose your own paired Mac." }, { status: 403 });
    }
    const saved = await (db as any).deviceTunnelBinding.updateMany({ where, data: {
        ...clearOrder, status: "offline", networkType: null, lastVerifiedAt: null, lastSeenAt: null, egressIpMasked: null,
        lastProofBytesToDevice: null, lastProofBytesFromDevice: null, lastProofMessageHash: null,
        ...(input.automatic ? { stoPolicyId: randomUUID(), stoAdminId: userId,
            stoComputerId: input.computer, stoEpoch: binding.assignmentEpoch } : {}),
    } });
    if (saved.count !== 1) return NextResponse.json({ error: "Assignment changed. Refresh Devices." }, { status: 409 });
    return NextResponse.json({ success: true });
}

export async function POST(req: NextRequest) {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const location = await getLocationContext();
    if (!location) return NextResponse.json({ error: "No location" }, { status: 404 });
    if (!await verifyUserIsLocationAdmin(userId, location.id)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const deviceId = String(body?.deviceId || "").trim();
    if (!deviceId) return NextResponse.json({ error: "Missing deviceId" }, { status: 400 });

    const device = await (db as any).smsRelayDevice.findFirst({
        where: {
            id: deviceId,
            locationId: location.id,
            paired: true,
            deviceApiTokenHash: { not: null },
            tunnelRevokedAt: null,
            capabilities: { has: "whatsapp_egress" },
        },
    });
    if (!device || !allowedRelayDevice(location.authRealm, device) || !canBindWhatsApp(device)) {
        return NextResponse.json({ error: "This device is not ready for STO Secure Delivery." }, { status: 409 });
    }

    const currentSession = await db.whatsAppWebBridgeSession.findUnique({
        where: { locationId: location.id }, include: { tunnelBinding: { include: { device: { select: { platform: true, capabilities: true } } } } },
    });
    const previous = currentSession?.tunnelBinding;
    if (device.platform === "ios" && previous && previous.deviceId !== deviceId && previous.desiredState !== "disabled") {
        return NextResponse.json({ error: "Disable the assigned phone before switching to an iPhone." }, { status: 409 });
    }
    if (currentSession && !["disconnected", "failed"].includes(String(currentSession.status || ""))) {
        await stopWhatsAppWebBridgeSession(location.id);
    }

    const binding = await db.$transaction(async tx => {
        // The worker stop can take seconds. Recheck and lock the phone before granting access.
        const locked = await tx.smsRelayDevice.updateMany({
            where: {
                id: deviceId, locationId: location.id, paired: true, tunnelRevokedAt: null,
                platform: device.platform, capabilities: { equals: device.capabilities },
                deviceApiTokenHash: device.deviceApiTokenHash, tunnelPublicKey: device.tunnelPublicKey,
                tunnelCredentialVersion: device.tunnelCredentialVersion,
            },
            data: { tunnelChallengeHash: null, tunnelChallengeExpiresAt: null },
        });
        if (!locked.count) return null;
        const session = await tx.whatsAppWebBridgeSession.upsert({
            where: { locationId: location.id },
            create: {
                locationId: location.id,
                sessionId: buildWhatsAppWebBridgeSessionId(location.id),
                status: "disconnected",
                isDefaultOutbound: true,
                egressMode: "device_tunnel",
            },
            update: { egressMode: "device_tunnel" },
        });

        // The session upsert serializes competing admin selections. Never replace
        // a phone that another administrator just selected.
        const existing = await tx.deviceTunnelBinding.findUnique({ where: { sessionId: session.id } });
        if (existing?.id !== previous?.id || existing?.assignmentEpoch !== previous?.assignmentEpoch) return null;

        // The session has one binding. Audit records reference it permanently.
        // Fence the old assignment, even when selecting the same phone again.
        const next = await tx.deviceTunnelBinding.upsert({
            where: { sessionId: session.id, locationId: location.id },
            create: { locationId: location.id, deviceId, sessionId: session.id },
            update: {
                ...clearOrder, deviceId, desiredState: "active", status: "offline",
                assignmentEpoch: { increment: 1 }, assignedAt: null, drainRequestedAt: null,
                gatewayNodeId: null, networkType: null, egressIpMasked: null,
                lastConnectedAt: null, lastSeenAt: null, lastTrafficAt: null, lastVerifiedAt: null,
                lastProofMessageHash: null, lastProofBytesToDevice: null, lastProofBytesFromDevice: null,
                lastReconnectRequestId: null, lastReconnectRequestedAt: null, lastReconnectAttemptedAt: null,
                lastReconnectErrorCode: null, lastDeviceRuntimeState: null, batteryOptimizationIgnored: null,
                lastError: null,
            },
        });
        await tx.deviceTunnelSessionLease.updateMany({
            where: { bindingId: next.id, sessionId: session.id },
            data: { state: "expired", expiresAt: new Date() },
        });
        return next;
    });
    if (!binding) return NextResponse.json({ error: "Device authorization changed." }, { status: 409 });

    let canary;
    try {
        canary = resolveDeviceTunnelCanary({
            locationId: location.id,
            sessionId: binding.sessionId,
            bindingId: binding.id,
        });
    } catch {
        return NextResponse.json({ error: "STO Secure Delivery is not configured correctly." }, { status: 503 });
    }
    if (requiresIPhoneGatewayScope(device.platform) && !canary.active) {
        return NextResponse.json({ error: "WhatsApp Web is unavailable. This iPhone needs an active gateway assignment." }, { status: 503 });
    }
    if (canary.selected && !canary.active) {
        return NextResponse.json({ error: "STO Secure Delivery prerequisites are incomplete." }, { status: 503 });
    }

    if (canary.active) {
        try {
            const assignment = await assignDeviceTunnelBindingToGateway({
                db: db as any,
                bindingId: binding.id,
                expectedDeviceId: binding.deviceId,
                expectedAssignmentEpoch: binding.assignmentEpoch,
                region: String(process.env.DEVICE_TUNNEL_GATEWAY_REGION || "").trim() || null,
                requiredNodeId: canary.scope.gatewayNodeId,
            });
            if (assignment.deviceId !== deviceId || assignment.gatewayNode.publicUrl !== canary.scope.gatewayUrl) {
                throw new Error("Canary gateway URL does not match the registered node URL");
            }
        } catch (error: any) {
            console.warn("[Device Tunnel] WhatsApp egress binding has no eligible gateway", {
                locationRef: redactOperationalIdentifier(location.id, "location"),
                bindingRef: redactOperationalIdentifier(binding.id, "binding"),
                reason: "assignment_failed",
            });
            return NextResponse.json({ error: "STO Secure Delivery is temporarily unavailable." }, { status: 503 });
        }
    }

    console.info("[Device Tunnel] WhatsApp egress binding changed", {
        actorRef: redactOperationalIdentifier(userId, "actor"),
        locationRef: redactOperationalIdentifier(location.id, "location"),
        deviceRef: redactOperationalIdentifier(deviceId, "device"),
        bindingRef: redactOperationalIdentifier(binding.id, "binding"),
    });
    return NextResponse.json({ success: true });
}

export async function DELETE() {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const location = await getLocationContext();
    if (!location) return NextResponse.json({ error: "No location" }, { status: 404 });
    if (!await verifyUserIsLocationAdmin(userId, location.id)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const session = await db.whatsAppWebBridgeSession.findUnique({
        where: { locationId: location.id }, include: { tunnelBinding: { include: { device: { select: { platform: true, capabilities: true } } } } },
    });
    const binding = session?.tunnelBinding;
    if (!session || session.egressMode !== "device_tunnel" || !binding || binding.desiredState === "disabled") {
        return NextResponse.json({ success: true });
    }
    if (!allowedRelayDevice(location.authRealm, binding.device)) {
        return NextResponse.json({ error: "Unsupported phone" }, { status: 403 });
    }
    const changed = await db.$transaction(async tx => {
        const now = new Date();
        const result = await tx.deviceTunnelBinding.updateMany({
            where: {
                id: binding.id, locationId: location.id, sessionId: session.id,
                deviceId: binding.deviceId, assignmentEpoch: binding.assignmentEpoch,
            },
            data: {
                ...clearOrder, status: "revoked", desiredState: "disabled", drainRequestedAt: now,
                assignmentEpoch: { increment: 1 }, gatewayNodeId: null,
            },
        });
        if (!result.count) return false;
        await tx.deviceTunnelSessionLease.updateMany({
            where: { bindingId: binding.id, sessionId: session.id },
            data: { state: "expired", expiresAt: now },
        });
        await tx.whatsAppWebBridgeSession.update({
            where: { id: session.id, locationId: location.id },
            data: { egressMode: "device_tunnel", status: "disconnected", isDefaultOutbound: false },
        });
        return true;
    });
    if (!changed) return NextResponse.json({ error: "Binding changed. Refresh and retry." }, { status: 409 });
    if (!["disconnected", "failed"].includes(session.status)) {
        try {
            await stopWhatsAppWebBridgeSession(location.id);
        } catch {
            return NextResponse.json({ success: true, warning: "Routing disabled. Could not confirm WhatsApp worker shutdown." });
        }
    }
    return NextResponse.json({ success: true });
}
