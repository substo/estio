import type { PrismaClient } from "@prisma/client";
import { resolveDeviceTunnelCanary, testRoutePermitted } from "@/lib/device-tunnel/canary-control";
import { canBindWhatsApp, requiresIPhoneGatewayScope } from "@/lib/sms-relay/egress";
import { allowedRelayDevice } from "@/lib/sms-relay/realm";

export type LinkedPhoneBlock = "gateway_required" | "device_required" | "iphone_offline" | "phone_offline" | "route_unknown" | "service_offline";

// Only return a reason. No device credentials, scope identifiers or gateway details reach the client.
export async function linkedPhoneBlock(db: Pick<PrismaClient, "whatsAppWebBridgeSession">, locationId: string,
    health: { reachable?: boolean; ok?: boolean } | null): Promise<LinkedPhoneBlock | null> {
    try {
        const session = await db.whatsAppWebBridgeSession.findUnique({
            where: { locationId },
            select: {
                id: true, egressMode: true, location: { select: { authRealm: true } },
                tunnelBinding: { select: {
                    id: true, locationId: true, sessionId: true, desiredState: true, status: true, lastSeenAt: true,
                    device: { select: {
                        id: true, locationId: true, platform: true, capabilities: true, paired: true,
                        tunnelRevokedAt: true, tunnelPublicKey: true, deviceApiTokenHash: true,
                    } },
                } },
            },
        });
        if (process.env.DEVICE_TUNNEL_TEST_DEVICE_ID && session?.egressMode !== "device_tunnel") return "service_offline";
        if (session?.egressMode === "device_tunnel") {
            const b = session.tunnelBinding;
            if (!b || b.locationId !== locationId || b.sessionId !== session.id || b.device.locationId !== locationId ||
                b.status === "revoked" || b.desiredState !== "active" ||
                !allowedRelayDevice(session.location.authRealm, b.device) || !canBindWhatsApp(b.device)) return "device_required";
            if (requiresIPhoneGatewayScope(b.device.platform) || process.env.DEVICE_TUNNEL_TEST_DEVICE_ID) {
                const route = resolveDeviceTunnelCanary({ locationId, sessionId: session.id, bindingId: b.id });
                if (!route.active || !testRoutePermitted(b.device.id, route.active)) return "gateway_required";
            }
            if (!health?.reachable || !health.ok) return "service_offline";
            const age = Date.now() - (b.lastSeenAt?.getTime() ?? 0);
            if (b.status !== "online" || !(age >= 0 && age < 45_000)) {
                return b.device.platform === "ios" ? "iphone_offline" : "phone_offline";
            }
        }
        return health?.reachable && health.ok ? null : "service_offline";
    } catch {
        return "route_unknown";
    }
}
