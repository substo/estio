import { authorizedScope, stoComputers } from "@/lib/device-tunnel/sto-policy";
import { allowedRelayDevice } from "@/lib/sms-relay/realm";
import { resolveDeviceTunnelCanary } from "@/lib/device-tunnel/canary-control";
import { canBindWhatsApp, requiresIPhoneGatewayScope } from "@/lib/sms-relay/egress";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import db from "@/lib/db";
import { getLocationContext } from "@/lib/auth/location-context";
import { getWhatsAppWebBridgeHealth } from "@/lib/whatsapp/web-bridge";
import { redactOperationalIdentifier } from "@/lib/device-tunnel/operational-redaction";
import { verifyUserIsLocationAdmin } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

export async function GET() {
    const { userId, actor } = await auth();
    if (!userId || actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const location = await getLocationContext();
    if (!location) return NextResponse.json({ error: "No location" }, { status: 404 });
    if (!await verifyUserIsLocationAdmin(userId, location.id)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [session, bridgeHealth] = await Promise.all([
        (db as any).whatsAppWebBridgeSession.findUnique({
            where: { locationId: location.id },
            include: {
                tunnelBinding: {
                    include: {
                        device: {
                            select: {
                                id: true,
                                label: true,
                                platform: true,
                                status: true,
                                paired: true,
                                capabilities: true,
                                appVersion: true,
                                lastSeenAt: true,
                                tunnelRevokedAt: true,
                                tunnelPublicKey: true,
                                deviceApiTokenHash: true,
                                locationId: true,
                            },
                        },
                    },
                },
                authPlacement: {
                    select: {
                        state: true,
                    },
                },
            },
        }),
        getWhatsAppWebBridgeHealth().catch(() => null),
    ]);
    const rawBinding = session?.tunnelBinding || null;
    const binding = rawBinding
        && rawBinding.status !== "revoked"
        && session.egressMode === "device_tunnel"
        && rawBinding.desiredState === "active"
        && rawBinding.locationId === location.id
        && rawBinding.device.locationId === location.id
        && allowedRelayDevice(location.authRealm, rawBinding.device) && canBindWhatsApp(rawBinding.device)
        ? rawBinding
        : null;
    let gatewayUnavailable = false;
    if (binding && requiresIPhoneGatewayScope(binding.device.platform)) {
        try {
            gatewayUnavailable = !resolveDeviceTunnelCanary({
                locationId: location.id, sessionId: binding.sessionId, bindingId: binding.id,
            }).active;
        } catch {
            gatewayUnavailable = true;
        }
    }
    const automatic = Boolean(binding?.stoPolicyId && binding.stoEpoch === binding.assignmentEpoch);
    let orderAvailable = false;
    try { orderAvailable = Boolean(binding && authorizedScope(binding)); } catch { /* Leave phone-only. */ }
    if (automatic && !orderAvailable) gatewayUnavailable = true;
    const computers = binding && orderAvailable ? await stoComputers(db, location.id, userId).catch(() => []) : [];
    const sessionRef = redactOperationalIdentifier(session?.sessionId, "session");
    const locationRef = redactOperationalIdentifier(location.id, "location");
    const workerSession = (bridgeHealth?.sessions || []).find((candidate: any) =>
        candidate?.sessionId === session?.sessionId
        || candidate?.locationId === location.id
        || candidate?.sessionRef === sessionRef
        || candidate?.locationRef === locationRef
    );
    const age = binding?.lastSeenAt ? Date.now() - new Date(binding.lastSeenAt).getTime() : Infinity;
    const fresh = age >= 0 && age < 45_000;
    const proof = binding?.lastVerifiedAt ? {
        verifiedAt: binding.lastVerifiedAt,
        networkType: binding.networkType,
    } : null;
    const serializableBinding = binding ? {
        order: { id: binding.id, epoch: binding.assignmentEpoch, policy: binding.stoPolicyId ?? null,
            automatic, available: orderAvailable, computers, computer: automatic ? binding.stoComputerId : null,
            route: automatic && orderAvailable && fresh && binding.status === "online" ? binding.stoRoute : null,
            mobileOnline: automatic && orderAvailable && fresh && binding.status === "online" && binding.stoMobileOnline },
        device: {
            id: binding.device.id,
            label: binding.device.label,
            platform: binding.device.platform,
            appVersion: binding.device.appVersion,
            lastSeenAt: binding.device.lastSeenAt,
        },
        networkType: binding.networkType,
        lastConnectedAt: binding.lastConnectedAt,
        lastVerifiedAt: binding.lastVerifiedAt,
        lastSeenAt: binding.lastSeenAt,
        reconnectGeneration: binding.reconnectGeneration,
        lastReconnectRequestedAt: binding.lastReconnectRequestedAt,
        lastReconnectAttemptedAt: binding.lastReconnectAttemptedAt,
        lastReconnectErrorCode: binding.lastReconnectErrorCode,
        lastDeviceRuntimeState: binding.lastDeviceRuntimeState,
        batteryOptimizationIgnored: binding.batteryOptimizationIgnored,
    } : null;
    return NextResponse.json({
        egressMode: session?.egressMode || "server",
        browserStatus: !bridgeHealth?.reachable || !bridgeHealth.ok || !workerSession ? "unavailable"
            : workerSession.ready ? "ready"
            : workerSession.status === "ready" ? "unavailable" : workerSession.status || "disconnected",
        gatewayUnavailable,
        tunnelStatus: !gatewayUnavailable && binding?.status === "online" && fresh ? "online" : binding ? "offline" : "unbound",
        binding: serializableBinding,
        proof,
        protectedSession: {
            enabled: workerSession?.sessionAuthMode === "encrypted_snapshot"
                && workerSession?.runtimeLeaseEnforced === true,
            ready: workerSession?.sessionAuthMode === "encrypted_snapshot"
                && workerSession.runtimeLeaseEnforced === true
                && workerSession.authDurableReady === true
                && workerSession?.authState === "attached",
            state: workerSession?.authState || session?.authPlacement?.state || "unavailable",
        },
    }, { headers: { "Cache-Control": "private, no-store" } });
}
