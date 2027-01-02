import { findMatchingWhatsAppWebBridgeHealthSession } from "./web-bridge-diagnostics";
import type { WhatsAppWebBridgeHealth, WhatsAppWebBridgeSessionRow } from "./web-bridge";
import type { PrismaClient } from "@prisma/client";
import { resolveDeviceTunnelCanary, testRoutePermitted } from "@/lib/device-tunnel/canary-control";
import { canBindWhatsApp, requiresIPhoneGatewayScope } from "@/lib/sms-relay/egress";
import { allowedRelayDevice } from "@/lib/sms-relay/realm";

export type LinkedPhoneBlock = "gateway_required" | "device_required" | "iphone_offline" | "phone_offline" | "route_unknown" | "service_offline";

// Keep binding and gateway identifiers server-side. Expose only the active network and login state.
type Route = {
    block: LinkedPhoneBlock | null;
    iphone: boolean;
    connectedAt: Date | null;
    automatic?: boolean;
    activeRoute?: string | null;
    savingLogin?: boolean;
    savedLogin?: boolean;
    relinkRequired?: boolean;
};

export async function linkedPhoneBlock(db: Pick<PrismaClient, "whatsAppWebBridgeSession">, locationId: string,
    health: { reachable?: boolean; ok?: boolean } | null): Promise<LinkedPhoneBlock | null> {
    return (await linkedPhoneRoute(db, locationId, health)).block;
}

export async function linkedPhoneRoute(db: Pick<PrismaClient, "whatsAppWebBridgeSession">, locationId: string,
    health: { reachable?: boolean; ok?: boolean } | null): Promise<Route> {
    const blocked = (block: LinkedPhoneBlock): Route => ({ block, iphone: block === "iphone_offline", connectedAt: null });
    try {
        const session = await db.whatsAppWebBridgeSession.findUnique({
            where: { locationId },
            select: {
                id: true, egressMode: true, authPlacement: { select: { state: true, currentGeneration: true } }, location: { select: { authRealm: true } },
                tunnelBinding: { select: {
                    stoRoute: true, stoPolicyId: true, stoEpoch: true, assignmentEpoch: true, id: true, locationId: true, sessionId: true, desiredState: true, status: true, lastSeenAt: true, lastConnectedAt: true,
                    device: { select: {
                        id: true, locationId: true, platform: true, capabilities: true, paired: true,
                        tunnelRevokedAt: true, tunnelPublicKey: true, deviceApiTokenHash: true,
                    } },
                } },
            },
        });
        if (process.env.DEVICE_TUNNEL_TEST_DEVICE_ID && session?.egressMode !== "device_tunnel") return blocked("service_offline");
        if (session?.egressMode === "device_tunnel") {
            const b = session.tunnelBinding;
            if (!b || b.locationId !== locationId || b.sessionId !== session.id || b.device.locationId !== locationId ||
                b.status === "revoked" || b.desiredState !== "active" ||
                !allowedRelayDevice(session.location.authRealm, b.device) || !canBindWhatsApp(b.device)) return blocked("device_required");
            if (b.stoPolicyId || requiresIPhoneGatewayScope(b.device.platform) || process.env.DEVICE_TUNNEL_TEST_DEVICE_ID) {
                const route = resolveDeviceTunnelCanary({ locationId, sessionId: session.id, bindingId: b.id });
                if (!route.active || !testRoutePermitted(b.device.id, route.active)) return blocked("gateway_required");
            }
            const automatic = Boolean(b.stoPolicyId && b.stoEpoch === b.assignmentEpoch);
            const savedLogin = Boolean(session.authPlacement && session.authPlacement.currentGeneration > 0 &&
                session.authPlacement.state !== "relink_required");
            if (!health?.reachable || !health.ok) return { ...blocked("service_offline"), automatic, savedLogin };
            const age = Date.now() - (b.lastSeenAt?.getTime() ?? 0);
            if (b.status !== "online" || !(age >= 0 && age < 45_000)) {
                if (automatic) return { ...blocked("route_unknown"), automatic, savedLogin };
                if (b.device.platform !== "ios") return blocked("phone_offline");
                return { ...blocked("iphone_offline"), savedLogin, relinkRequired: session.authPlacement?.state === "relink_required" };
            }
            return {
                automatic, savedLogin, savingLogin: !savedLogin && session.authPlacement?.state === "detaching",
                activeRoute: automatic ? b.stoRoute : null,
                block: null, iphone: b.device.platform === "ios", connectedAt: b.lastConnectedAt,
            };
        }
        return health?.reachable && health.ok ? { block: null, iphone: false, connectedAt: null } : blocked("service_offline");
    } catch {
        return blocked("route_unknown");
    }
}

// A reconnect can leave a QR from the previous browser in the database. A heartbeat
// advances lastSeenAt, so use the QR event time and the live worker instead.
export function currentLinkCode(route: Route, session: WhatsAppWebBridgeSessionRow | null,
    health: WhatsAppWebBridgeHealth, now = Date.now()) {
    if (route.block || session?.status !== "qr" || !session.qrCode) return "";
    if (!route.iphone) return session.qrCode;
    const worker = findMatchingWhatsAppWebBridgeHealthSession({
        sessions: health.sessions, sessionId: session.sessionId, locationId: session.locationId,
    });
    const issued = Date.parse(session.metadata?.qrIssuedAt ?? "");
    const started = Date.parse(worker?.startedAt ?? "");
    const event = Date.parse(worker?.lastEventAt ?? "");
    return health.ok && health.reachable && worker?.status === "qr" && !worker.ready && !worker.restarting
        && route.connectedAt && started >= route.connectedAt.getTime() && event >= started
        && issued >= event && issued <= now && now - event < 90_000 ? session.qrCode : "";
}
