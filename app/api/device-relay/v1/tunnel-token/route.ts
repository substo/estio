import { acceptsRelayHost, allowedRelayDevice } from "@/lib/sms-relay/realm";
import { canBindWhatsApp, requiresIPhoneGatewayScope } from "@/lib/sms-relay/egress";
import { NextRequest, NextResponse } from "next/server";
import db from "@/lib/db";
import { extractDeviceFromAuthHeader, hashDeviceToken } from "@/lib/sms-relay/auth";
import {
    DEVICE_TUNNEL_TOKEN_TTL_SECONDS,
    generateTunnelChallenge,
    hashTunnelChallenge,
    issueDeviceTunnelToken,
    verifyTunnelChallengeSignature,
} from "@/lib/device-tunnel/auth";
import { assignDeviceTunnelBindingToGateway } from "@/lib/device-tunnel/assignment";
import { resolveDeviceTunnelCanary, testRoutePermitted } from "@/lib/device-tunnel/canary-control";
import { resolveDeviceTunnelTokenRouting } from "@/lib/device-tunnel/token-routing";

export const dynamic = "force-dynamic";

function getBearerToken(authHeader: string | null) {
    return String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
}

export async function POST(req: NextRequest) {
    const authHeader = req.headers.get("authorization");
    const payload = extractDeviceFromAuthHeader(authHeader);
    const rawDeviceToken = getBearerToken(authHeader);
    if (!authHeader?.startsWith("Bearer ") || !payload || !rawDeviceToken) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "challenge").trim();
    const device = await (db as any).smsRelayDevice.findFirst({
        where: {
            id: payload.deviceId,
            locationId: payload.locationId,
            paired: true,
            deviceApiTokenHash: hashDeviceToken(rawDeviceToken),
            tunnelRevokedAt: null,
            capabilities: { has: "whatsapp_egress" },
        },
        include: { location: { select: { authRealm: true } }, tunnelBinding: { include: { session: { select: { locationId: true, egressMode: true } } } } },
    });
    if (!device || !acceptsRelayHost(req, device.platform, device.location.authRealm) || !allowedRelayDevice(device.location.authRealm, device) || !canBindWhatsApp(device) || !device.tunnelBinding
        || device.tunnelBinding.desiredState !== "active" || device.tunnelBinding.status === "revoked"
        || device.tunnelBinding.locationId !== device.locationId
        || device.tunnelBinding.deviceId !== device.id
        || device.tunnelBinding.session?.locationId !== device.locationId
        || device.tunnelBinding.session.egressMode !== "device_tunnel") {
        return NextResponse.json({ error: "Device is not bound for WhatsApp egress" }, { status: 403 });
    }

    const scope = {
        id: device.id, locationId: payload.locationId, paired: true,
        deviceApiTokenHash: hashDeviceToken(rawDeviceToken),
        tunnelRevokedAt: null, tunnelCredentialVersion: device.tunnelCredentialVersion,
        tunnelPublicKey: device.tunnelPublicKey, capabilities: { equals: device.capabilities },
        tunnelBinding: { is: {
            id: device.tunnelBinding.id, desiredState: "active", status: { not: "revoked" },
            assignmentEpoch: device.tunnelBinding.assignmentEpoch,
        } },
    };
    if (action === "challenge") {
        const challenge = generateTunnelChallenge();
        const saved = await db.smsRelayDevice.updateMany({
            where: scope,
            data: {
                tunnelChallengeHash: challenge.challengeHash,
                tunnelChallengeExpiresAt: challenge.expiresAt,
            },
        });
        if (!saved.count) return NextResponse.json({ error: "Binding changed" }, { status: 403 });
        return NextResponse.json({
            challenge: challenge.challenge,
            expiresAt: challenge.expiresAt.toISOString(),
            credentialVersion: device.tunnelCredentialVersion,
        });
    }

    if (action !== "exchange") {
        return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
    }

    const challenge = String(body?.challenge || "").trim();
    const signature = String(body?.signature || "").trim();
    if (!challenge || !signature) {
        return NextResponse.json({ error: "Missing challenge or signature" }, { status: 400 });
    }
    if (
        device.tunnelChallengeHash !== hashTunnelChallenge(challenge)
        || !device.tunnelChallengeExpiresAt
        || new Date(device.tunnelChallengeExpiresAt).getTime() <= Date.now()
    ) {
        return NextResponse.json({ error: "Challenge is invalid or expired" }, { status: 401 });
    }
    if (!verifyTunnelChallengeSignature({
        publicKeyBase64: device.tunnelPublicKey,
        challenge,
        signatureBase64: signature,
    })) {
        return NextResponse.json({ error: "Invalid device signature" }, { status: 401 });
    }

    const claimed = await (db as any).smsRelayDevice.updateMany({
        where: {
            ...scope,
            tunnelChallengeHash: device.tunnelChallengeHash,
            tunnelChallengeExpiresAt: { gt: new Date() },
        },
        data: { tunnelChallengeHash: null, tunnelChallengeExpiresAt: null },
    });
    if (!Number(claimed?.count || 0)) {
        return NextResponse.json({ error: "Challenge was already used" }, { status: 409 });
    }

    const current = await (db as any).smsRelayDevice.findFirst({
        where: scope,
        include: {
            tunnelBinding: {
                include: {
                    session: { select: { id: true, locationId: true, egressMode: true } },
                    gatewayNode: { select: { id: true, publicUrl: true } },
                },
            },
        },
    });
    if (
        !current?.tunnelPublicKey
        || !current.tunnelBinding
        || current.tunnelBinding.locationId !== current.locationId
        || current.tunnelBinding.deviceId !== current.id
        || current.tunnelBinding.session?.locationId !== current.locationId
        || current.tunnelBinding.session?.egressMode !== "device_tunnel"
    ) {
        return NextResponse.json({ error: "Device binding authorization changed" }, { status: 403 });
    }

    let canary;
    try {
        canary = resolveDeviceTunnelCanary({
            locationId: current.locationId,
            sessionId: current.tunnelBinding.sessionId,
            bindingId: current.tunnelBinding.id,
        });
    } catch {
        return NextResponse.json({ error: "Device tunnel canary configuration is invalid" }, { status: 503 });
    }
    if (!testRoutePermitted(current.id, canary.active) || (requiresIPhoneGatewayScope(current.platform) && !canary.active)) {
        return NextResponse.json({ error: "WhatsApp Web is unavailable. This iPhone needs an active gateway assignment." }, { status: 503 });
    }
    if (canary.selected && !canary.active) {
        return NextResponse.json({ error: "Device tunnel canary prerequisites are incomplete" }, { status: 503 });
    }
    const distributedPlacement = canary.active;
    let binding = current.tunnelBinding;
    if (distributedPlacement) {
        try {
            const assignment = await assignDeviceTunnelBindingToGateway({
                db: db as any,
                bindingId: binding.id,
                expectedDeviceId: binding.deviceId,
                expectedAssignmentEpoch: binding.assignmentEpoch,
                region: String(process.env.DEVICE_TUNNEL_GATEWAY_REGION || "").trim() || null,
                requiredNodeId: canary.scope.gatewayNodeId,
            });
            if (assignment.deviceId !== current.id || assignment.gatewayNode.publicUrl !== canary.scope.gatewayUrl) {
                throw new Error("Canary gateway URL does not match the registered node URL");
            }
            binding = {
                ...binding,
                gatewayNodeId: assignment.gatewayNodeId,
                assignmentEpoch: assignment.assignmentEpoch,
                gatewayNode: assignment.gatewayNode,
            };
        } catch {
            return NextResponse.json({ error: "No healthy device tunnel gateway is available" }, { status: 503 });
        }
    }

    let nodeId: string;
    let gatewayUrl: string;
    try {
        ({ nodeId, gatewayUrl } = resolveDeviceTunnelTokenRouting({ distributedPlacement, binding }));
    } catch {
        return NextResponse.json({ error: "Device tunnel gateway is not configured" }, { status: 503 });
    }

    const token = issueDeviceTunnelToken({
        nodeId,
        sessionId: binding.sessionId,
        deviceId: current.id,
        locationId: current.locationId,
        bindingId: binding.id,
        assignmentEpoch: Number(binding.assignmentEpoch || 0),
        credentialVersion: Number(current.tunnelCredentialVersion || 1),
        placementMode: distributedPlacement ? "distributed_canary" : "compatibility",
    });

    return NextResponse.json({
        tunnelToken: token,
        gatewayUrl,
        expiresInSeconds: DEVICE_TUNNEL_TOKEN_TTL_SECONDS,
        bindingId: binding.id,
        nodeId,
        assignmentEpoch: Number(binding.assignmentEpoch || 0),
        placementMode: distributedPlacement ? "distributed_canary" : "compatibility",
    });
}
