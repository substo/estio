import type { DeviceTunnelTokenPayload } from "./auth";

export type BindingScope = Pick<DeviceTunnelTokenPayload, "nodeId" | "bindingId" | "deviceId" |
    "sessionId" | "locationId" | "assignmentEpoch" | "credentialVersion">;

type GatewayAuthorizationDb = {
    deviceTunnelBinding: {
        findFirst(args: unknown): Promise<any>;
    };
};

// Read the platform from the registered device, never from a WebSocket frame.
function tunnelGrant(token: BindingScope) {
    return {
        device: {
            id: token.deviceId,
            locationId: token.locationId,
            paired: true,
            deviceApiTokenHash: { not: null },
            tunnelPublicKey: { not: null },
            tunnelRevokedAt: null,
            tunnelCredentialVersion: token.credentialVersion,
            capabilities: { has: "whatsapp_egress" },
        },
        session: {
            id: token.sessionId,
            locationId: token.locationId,
            egressMode: "device_tunnel",
        },
    };
}

// A reconnect request fences the old iPhone connection. The next grant reads
// the new generation without setting the independent SMS readiness timestamp.
export function iphoneConnectionFilter(token: BindingScope, reconnectGeneration: number) {
    const grant = tunnelGrant(token);
    return {
        id: token.bindingId,
        locationId: token.locationId,
        sessionId: token.sessionId,
        deviceId: token.deviceId,
        assignmentEpoch: token.assignmentEpoch,
        desiredState: "active",
        status: { not: "revoked" },
        reconnectGeneration,
        device: { ...grant.device, platform: "ios" },
        session: grant.session,
    };
}

export async function authorizeDeviceTunnelGatewayConnection(args: {
    db: GatewayAuthorizationDb;
    token: BindingScope;
    gatewayNodeId: string;
    distributedPlacement: boolean;
    now?: Date;
    heartbeatTimeoutMs?: number;
}) {
    if (args.token.nodeId !== args.gatewayNodeId) throw new Error("Tunnel token belongs to another gateway node");
    const heartbeatCutoff = new Date((args.now || new Date()).getTime() - (args.heartbeatTimeoutMs ?? 45_000));
    const binding = await args.db.deviceTunnelBinding.findFirst({
        where: {
            id: args.token.bindingId,
            deviceId: args.token.deviceId,
            locationId: args.token.locationId,
            sessionId: args.token.sessionId,
            assignmentEpoch: args.token.assignmentEpoch,
            desiredState: "active",
            status: { not: "revoked" },
            ...(args.distributedPlacement ? {
                gatewayNodeId: args.gatewayNodeId,
                gatewayNode: {
                    status: "online",
                    lastHeartbeatAt: { gte: heartbeatCutoff },
                },
            } : {}),
            ...tunnelGrant(args.token),
        },
        include: {
            device: { select: { platform: true } },
            session: { select: { id: true, sessionId: true, egressMode: true, status: true, isDefaultOutbound: true } },
        },
    });
    if (!binding) throw new Error("Tunnel token no longer matches its authorized binding");
    return binding;
}
