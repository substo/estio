import db from "@/lib/db";
import {
    isDeviceTunnelRuntimeLeaseEnforcementActive,
    validateDeviceTunnelRuntimeOwnership,
} from "@/lib/device-tunnel/runtime-ownership";

export const DEVICE_EGRESS_OFFLINE_CODE = "DEVICE_EGRESS_OFFLINE";
const TUNNEL_FRESHNESS_MS = Math.max(Number(process.env.DEVICE_TUNNEL_FRESHNESS_MS || 45_000), 10_000);

export type WhatsAppDeviceEgressStatus = {
    required: boolean;
    available: boolean;
    reason: string | null;
    sessionPhone: string | null;
};

export async function getWhatsAppDeviceEgressStatus(locationId: string): Promise<WhatsAppDeviceEgressStatus> {
    const session = await (db as any).whatsAppWebBridgeSession.findUnique({
        where: { locationId },
        include: { tunnelBinding: { include: {
            sessionLease: true,
            device: { select: { locationId: true, paired: true, tunnelRevokedAt: true, capabilities: true } },
        } } },
    }).catch(() => undefined);
    if (session === undefined) {
        return { required: true, available: false, reason: "Unable to verify WhatsApp routing.", sessionPhone: null };
    }
    if (session?.egressMode !== "device_tunnel") {
        return { required: false, available: true, reason: null, sessionPhone: session?.phone || null };
    }
    const binding = session.tunnelBinding;
    if (!binding) {
        return { required: true, available: false, reason: "No phone is assigned to route WhatsApp.", sessionPhone: session.phone || null };
    }
    const age = binding.lastSeenAt ? Date.now() - new Date(binding.lastSeenAt).getTime() : Infinity;
    const fresh = age >= 0 && age <= TUNNEL_FRESHNESS_MS;
    if (binding.desiredState !== "active" || binding.locationId !== locationId ||
        !binding.device?.paired || binding.device.locationId !== locationId ||
        binding.device.tunnelRevokedAt !== null || !binding.device.capabilities.includes("whatsapp_egress")) {
        return { required: true, available: false, reason: "This phone is no longer authorized to route WhatsApp.", sessionPhone: session.phone || null };
    }
    let runtimeOwned = true;
    if (isDeviceTunnelRuntimeLeaseEnforcementActive()) {
        const lease = binding.sessionLease;
        runtimeOwned = Boolean(
            lease
            && binding.gatewayNodeId
            && await validateDeviceTunnelRuntimeOwnership({
                db: db as any,
                ownership: {
                    locationId,
                    sessionId: session.id,
                    bindingId: binding.id,
                    gatewayNodeId: binding.gatewayNodeId,
                    assignmentEpoch: binding.assignmentEpoch,
                    ownerInstanceId: lease.ownerInstanceId,
                    leaseEpoch: lease.epoch,
                },
            })
        );
    }
    const available = binding.status === "online" && fresh && runtimeOwned;
    return {
        required: true,
        available,
        reason: available
            ? null
            : !runtimeOwned
                ? "The assigned gateway has no active lease."
                : binding.lastError || "The assigned phone is offline.",
        sessionPhone: session.phone || null,
    };
}

export function createDeviceEgressOfflineError(reason?: string | null) {
    const error: any = new Error(reason || "The phone that routes WhatsApp is offline.");
    error.code = DEVICE_EGRESS_OFFLINE_CODE;
    error.providerClassification = { retryable: true, reason: "device_egress_offline" };
    return error;
}

export function isDeviceEgressOfflineError(error: unknown) {
    return String((error as any)?.code || "") === DEVICE_EGRESS_OFFLINE_CODE;
}
