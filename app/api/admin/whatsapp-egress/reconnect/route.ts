import { allowedRelayDevice } from "@/lib/sms-relay/realm";
import { canBindWhatsApp } from "@/lib/sms-relay/egress";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import db from "@/lib/db";
import { getLocationContext } from "@/lib/auth/location-context";
import { verifyUserIsLocationAdmin } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const location = await getLocationContext();
    if (!location) return NextResponse.json({ error: "No location" }, { status: 404 });
    if (!await verifyUserIsLocationAdmin(userId, location.id)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const requestId = typeof body?.requestId === "string" && /^[a-zA-Z0-9_-]{8,100}$/.test(body.requestId)
        ? body.requestId
        : randomUUID();
    const session = await (db as any).whatsAppWebBridgeSession.findUnique({
        where: { locationId: location.id },
        select: {
            egressMode: true,
            tunnelBinding: {
                select: {
                    id: true,
                    locationId: true, assignmentEpoch: true,
                    desiredState: true, status: true, lastSeenAt: true,
                    device: { select: {
                        locationId: true, platform: true, paired: true, capabilities: true,
                        tunnelPublicKey: true, tunnelRevokedAt: true, deviceApiTokenHash: true,
                    } },
                    reconnectGeneration: true,
                    lastReconnectRequestId: true,
                    lastReconnectRequestedAt: true,
                },
            },
        },
    });
    const binding = session?.tunnelBinding;
    if (session?.egressMode !== "device_tunnel" || !binding || binding.locationId !== location.id
        || binding.device.locationId !== location.id || binding.desiredState !== "active"
        || binding.status === "revoked" || !allowedRelayDevice(location.authRealm, binding.device) || !canBindWhatsApp(binding.device)) {
        return NextResponse.json({ error: "STO Secure Delivery is not configured." }, { status: 409 });
    }

    const requestedAt = new Date();
    const iphone = binding.device.platform === "ios";
    const age = binding.lastSeenAt ? requestedAt.getTime() - binding.lastSeenAt.getTime() : Infinity;
    if (iphone && (binding.status !== "online" || age < 0 || age >= 45_000)) {
        return NextResponse.json({ error: "Open SIMRelay on the iPhone to reconnect." }, { status: 409 });
    }
    if (binding.lastReconnectRequestId === requestId) {
        return NextResponse.json({ accepted: true, requestId, generation: binding.reconnectGeneration,
            requestedAt: binding.lastReconnectRequestedAt?.toISOString() });
    }
    const changed = await (db as any).deviceTunnelBinding.updateMany({
        where: {
            id: binding.id, locationId: location.id,
            assignmentEpoch: binding.assignmentEpoch, desiredState: "active",
            ...(iphone ? { status: "online", lastSeenAt: { gt: new Date(requestedAt.getTime() - 45_000) } } : {}),
            OR: [
                { lastReconnectRequestId: null },
                { lastReconnectRequestId: { not: requestId } },
            ],
        },
        data: {
            // The previous socket loses authorization in this same update.
            ...(iphone ? { status: "offline" } : {}),
            reconnectGeneration: { increment: 1 },
            lastReconnectRequestId: requestId,
            lastReconnectRequestedAt: requestedAt,
            lastReconnectAttemptedAt: null,
            lastReconnectErrorCode: null,
        },
    });
    const updated = await db.deviceTunnelBinding.findFirst({
        where: { id: binding.id, locationId: location.id, desiredState: "active",
            assignmentEpoch: binding.assignmentEpoch, lastReconnectRequestId: requestId },
        select: { reconnectGeneration: true, lastReconnectRequestedAt: true },
    });
    if (!updated) return NextResponse.json({ error: "Binding changed. Refresh and retry." }, { status: 409 });
    return NextResponse.json({
        accepted: true,
        requestId,
        generation: updated.reconnectGeneration,
        requestedAt: updated.lastReconnectRequestedAt?.toISOString?.() || requestedAt.toISOString(),
    }, { status: Number(changed?.count || 0) === 1 ? 202 : 200 });
}
