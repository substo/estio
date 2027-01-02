import db from "@/lib/db";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";
import { settingsService } from "@/lib/settings/service";
import {
    buildWhatsAppWebBridgeSessionId,
    getWhatsAppWebBridgeHealth,
    getWhatsAppWebBridgeSession,
    restartWhatsAppWebBridgeSession,
    startWhatsAppWebBridgeSession,
    upsertWhatsAppWebBridgeSession,
} from "@/lib/whatsapp/web-bridge";
import { getStaleWhatsAppWebBridgeNonReadyReason } from "@/lib/whatsapp/web-bridge-readiness";
import { findMatchingWhatsAppWebBridgeHealthSession } from "@/lib/whatsapp/web-bridge-diagnostics";
import { buildStoSecureDeliveryStatus } from "@/lib/device-tunnel/sto-secure-delivery";

type LocationContext = {
    id: string;
};

export async function resolveLocationWhatsAppProviderMode(locationId: string) {
    const [doc, row] = await Promise.all([
        settingsService.getDocument<any>({
            scopeType: "LOCATION",
            scopeId: locationId,
            domain: SETTINGS_DOMAINS.LOCATION_INTEGRATIONS,
        }).catch(() => null),
        db.location.findUnique({
            where: { id: locationId },
            select: { whatsappProviderMode: true } as any,
        }).catch(() => null),
    ]);
    const mode = String(doc?.payload?.whatsappProviderMode || (row as any)?.whatsappProviderMode || "web_bridge");
    return mode === "evolution_linked" ? "web_bridge" : mode;
}

export function isStaleWebBridgeQrStatus(status: unknown, lastEventAt?: string | Date | null, lastSeenAt?: Date | null) {
    const normalized = String(status || "").toLowerCase();
    if (normalized !== "qr" && normalized !== "qrcode") return false;
    const value = lastEventAt || lastSeenAt;
    if (!value) return false;
    const timestamp = new Date(value).getTime();
    if (!Number.isFinite(timestamp)) return false;
    return Date.now() - timestamp > 90_000;
}

export function getStaleWebBridgeNonReadyReason(workerSession: any, lastSeenAt?: Date | null) {
    return getStaleWhatsAppWebBridgeNonReadyReason({
        status: workerSession?.status,
        ready: workerSession?.ready,
        lastEventAt: workerSession?.lastEventAt || lastSeenAt || null,
        startedAt: workerSession?.startedAt || null,
    });
}

export async function getWhatsAppWebBridgeStatusForLocation(location: LocationContext, readOnly = false) {
    const mode = await resolveLocationWhatsAppProviderMode(location.id);

    const [session, managedSession, health] = await Promise.all([
        getWhatsAppWebBridgeSession(location.id),
        (db as any).whatsAppWebBridgeSession.findUnique({
            where: { locationId: location.id },
            include: {
                tunnelBinding: {
                    include: {
                        device: {
                            select: {
                                label: true,
                                platform: true,
                                status: true,
                                appVersion: true,
                                lastSeenAt: true,
                                tunnelRevokedAt: true,
                            },
                        },
                    },
                },
                authPlacement: {
                    select: {
                        state: true,
                        recoveryStatus: true,
                    },
                },
            },
        }).catch(() => null),
        getWhatsAppWebBridgeHealth().catch((error: any) => ({
            reachable: false,
            ok: false,
            baseUrl: "",
            error: error?.message || "WhatsApp Web Bridge is not reachable.",
            sessions: [],
        })),
    ]);
    const expectedSessionId = session?.sessionId || buildWhatsAppWebBridgeSessionId(location.id);
    const workerSession = findMatchingWhatsAppWebBridgeHealthSession({
        sessions: health.sessions,
        sessionId: expectedSessionId,
        locationId: location.id,
    });
    const binding = managedSession?.tunnelBinding?.desiredState === "active" ? managedSession.tunnelBinding : null;
    const bindingFresh = Boolean(
        binding?.lastSeenAt
        && Date.now() - new Date(binding.lastSeenAt).getTime() <= 45_000
    );
    const automatic = Boolean(binding?.stoPolicyId && binding.stoEpoch === binding.assignmentEpoch);
    const route = automatic && bindingFresh && binding.status === "online" ? binding.stoRoute : null;
    const sto = buildStoSecureDeliveryStatus({
        automatic, route,
        configured: managedSession?.egressMode === "device_tunnel" && Boolean(binding),
        deviceAlias: route === "server" ? "Server" : route === "computer" ? "Computer" : binding?.device?.label || null,
        // The iPhone SMS poll can stop independently of the WhatsApp socket.
        deviceStatus: automatic || binding?.device?.platform === "ios" ? binding.status : binding?.device?.status || null,
        deviceRevoked: Boolean(binding?.device?.tunnelRevokedAt),
        bindingStatus: binding?.status || null,
        bindingFresh,
        networkType: binding?.networkType || null,
        lastConnectedAt: binding?.lastConnectedAt || null,
        lastSeenAt: binding?.lastSeenAt || null,
        lastVerifiedAt: binding?.lastVerifiedAt || null,
        workerReady: Boolean(workerSession?.ready),
        workerStatus: workerSession?.status || managedSession?.status || null,
        workerRestarting: Boolean(workerSession?.restarting),
        runtimeLeaseEnforced: Boolean(workerSession?.runtimeLeaseEnforced),
        sessionAuthMode: workerSession?.sessionAuthMode || null,
        authDurableReady: Boolean(workerSession?.authDurableReady),
        authState: workerSession?.authState || managedSession?.authPlacement?.state || null,
        recoveryStatus: managedSession?.authPlacement?.recoveryStatus || null,
    });

    if (readOnly) return { sto };
    if (health.reachable && workerSession?.ready) {
        const now = new Date();
        const lastReadyAt = workerSession.lastReadyAt ? new Date(workerSession.lastReadyAt) : now;
        await upsertWhatsAppWebBridgeSession(location.id, {
            sessionId: workerSession.sessionId || expectedSessionId,
            status: "ready",
            qrCode: null,
            phone: workerSession.phone || session?.phone || null,
            lastReadyAt,
            lastSeenAt: now,
            lastError: null,
            isDefaultOutbound: true,
        }).catch((error: any) => {
            console.warn("[WhatsApp Web Bridge] Failed to repair ready DB session from worker health:", error?.message || error);
        });
        return {
            provider: "web_bridge" as const,
            mode,
            status: "ready",
            qrcode: null,
            phone: workerSession.phone || session?.phone || null,
            lastSeenAt: workerSession.lastEventAt || session?.lastSeenAt?.toISOString?.() || null,
            lastReadyAt: workerSession.lastReadyAt || session?.lastReadyAt?.toISOString?.() || null,
            error: null as string | null,
            sto,
        };
    }

    if (health.reachable && workerSession) {
        const workerStatus = String(workerSession.status || "starting");
        const staleQr = isStaleWebBridgeQrStatus(workerStatus, workerSession.lastEventAt, session?.lastSeenAt || null);
        const staleNonReadyReason = getStaleWebBridgeNonReadyReason(workerSession, session?.lastSeenAt || null);
        if (staleQr || staleNonReadyReason) {
            void restartWhatsAppWebBridgeSession(location.id).catch((error: any) => {
                console.warn("[WhatsApp Web Bridge] Background stale session refresh failed:", error?.message || error);
            });
            return {
                provider: "web_bridge" as const,
                mode,
                status: "reconnecting",
                qrcode: null,
                phone: workerSession.phone || session?.phone || null,
                lastSeenAt: workerSession.lastEventAt || session?.lastSeenAt?.toISOString?.() || null,
                lastReadyAt: workerSession.lastReadyAt || session?.lastReadyAt?.toISOString?.() || null,
                error: "WhatsApp is reconnecting. Messages will remain queued until it is ready.",
                sto,
            };
        }
        return {
            provider: "web_bridge" as const,
            mode,
            status: workerStatus,
            qrcode: workerStatus === "qr" ? (session?.qrCode || null) : null,
            phone: workerSession.phone || session?.phone || null,
            lastSeenAt: workerSession.lastEventAt || session?.lastSeenAt?.toISOString?.() || null,
            lastReadyAt: workerSession.lastReadyAt || session?.lastReadyAt?.toISOString?.() || null,
            error: workerSession.lastError ? "WhatsApp is not ready. Check the connection and try again." : null,
            sto,
        };
    }

    if (session?.status === "ready" || session?.status === "authenticated" || session?.status === "starting") {
        void startWhatsAppWebBridgeSession(location.id).catch((error: any) => {
            console.warn("[WhatsApp Web Bridge] Background reconnect from status check failed:", error?.message || error);
        });
        return {
            provider: "web_bridge" as const,
            mode,
            status: "reconnecting",
            qrcode: null,
            phone: session?.phone || null,
            lastSeenAt: session?.lastSeenAt?.toISOString?.() || null,
            lastReadyAt: session?.lastReadyAt?.toISOString?.() || null,
            error: "WhatsApp is reconnecting. Messages will remain queued until it is ready.",
            sto,
        };
    }

    return {
        provider: "web_bridge" as const,
        mode,
        status: session?.status || "disconnected",
        qrcode: session?.qrCode || null,
        phone: session?.phone || null,
        lastSeenAt: session?.lastSeenAt?.toISOString?.() || null,
        lastReadyAt: session?.lastReadyAt?.toISOString?.() || null,
        error: session?.lastError ? "WhatsApp is not ready. Reconnect the linked session." : null,
        sto,
    };
}
