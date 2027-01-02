export type StoSecureDeliveryState =
    | "ready"
    | "reconnecting"
    | "device_offline"
    | "session_restoring"
    | "unavailable";

export type StoSecureDeliveryStatus = {
    configured: boolean;
    automatic?: boolean;
    route?: string | null;
    state: StoSecureDeliveryState;
    label: string;
    detail: string;
    deviceAlias: string | null;
    networkType: string | null;
    lastConnectedAt: string | null;
    lastSeenAt: string | null;
    lastVerifiedAt: string | null;
    protectedSession: boolean;
};

type StoSecureDeliveryStatusInput = {
    configured: boolean;
    automatic?: boolean;
    route?: string | null;
    deviceAlias?: string | null;
    deviceStatus?: string | null;
    deviceRevoked?: boolean;
    bindingStatus?: string | null;
    bindingFresh?: boolean;
    networkType?: string | null;
    lastConnectedAt?: string | Date | null;
    lastSeenAt?: string | Date | null;
    lastVerifiedAt?: string | Date | null;
    workerReady?: boolean;
    workerStatus?: string | null;
    workerRestarting?: boolean;
    runtimeLeaseEnforced?: boolean;
    sessionAuthMode?: string | null;
    authDurableReady?: boolean;
    authState?: string | null;
    recoveryStatus?: string | null;
};

function iso(value: string | Date | null | undefined) {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function normalize(value: unknown) {
    return String(value || "").trim().toLowerCase();
}

export function buildStoSecureDeliveryStatus(input: StoSecureDeliveryStatusInput): StoSecureDeliveryStatus {
    const base = {
        configured: input.configured,
        ...(input.automatic && { automatic: true, route: input.route }),
        deviceAlias: String(input.deviceAlias || "").trim() || null,
        networkType: normalize(input.networkType) || null,
        lastConnectedAt: iso(input.lastConnectedAt),
        lastSeenAt: iso(input.lastSeenAt),
        lastVerifiedAt: iso(input.lastVerifiedAt),
    };
    const authState = normalize(input.authState);
    const recoveryStatus = normalize(input.recoveryStatus);
    const workerStatus = normalize(input.workerStatus);
    const protectedSession = Boolean(
        input.runtimeLeaseEnforced
        && normalize(input.sessionAuthMode) === "encrypted_snapshot"
        && input.authDurableReady
        && authState === "attached"
        && recoveryStatus !== "quarantined"
        && recoveryStatus !== "relink_required"
    );

    if (!input.configured) {
        return {
            ...base,
            state: "unavailable",
            label: "STO Unavailable",
            detail: "STO Secure Delivery is not configured for this WhatsApp session.",
            protectedSession: false,
        };
    }

    if (
        input.deviceRevoked
        || ["revoked", "disabled"].includes(normalize(input.bindingStatus))
        || ["quarantined", "relink_required"].includes(authState)
        || ["quarantined", "relink_required"].includes(recoveryStatus)
    ) {
        return {
            ...base,
            state: "unavailable",
            label: "STO Unavailable",
            detail: authState === "relink_required" || recoveryStatus === "relink_required"
                ? "The protected WhatsApp session must be linked again."
                : "STO Secure Delivery needs administrator attention.",
            protectedSession: false,
        };
    }

    const deviceOnline = normalize(input.deviceStatus) === "online"
        && normalize(input.bindingStatus) === "online"
        && input.bindingFresh === true;
    if (!deviceOnline) {
        return {
            ...base,
            state: "device_offline",
            label: "STO Relay Offline",
            detail: "Estio cannot currently reach the STO relay. The phone may still be powered on; messages remain queued safely.",
            protectedSession,
        };
    }

    if (
        ["attaching", "detaching", "recovering"].includes(authState)
        || recoveryStatus === "restoring_previous"
    ) {
        return {
            ...base,
            state: "session_restoring",
            label: "WhatsApp Session Restoring",
            detail: "Estio is restoring and verifying the protected WhatsApp session.",
            protectedSession: false,
        };
    }

    if (!protectedSession) {
        return {
            ...base,
            state: "unavailable",
            label: "STO Unavailable",
            detail: "The encrypted session profile and exclusive runtime ownership are not both verified.",
            protectedSession: false,
        };
    }

    if (input.workerReady) {
        return {
            ...base,
            state: "ready",
            label: input.route === "server" ? "Server fallback" : "STO Ready",
            detail: input.route === "server" ? "WhatsApp uses the server IP while both device routes are unavailable."
                : input.route === "computer" ? "WhatsApp uses the selected computer’s network."
                : "WhatsApp is ready through the connected STO device and protected session.",
            protectedSession: true,
        };
    }

    if (
        input.workerRestarting
        || ["starting", "loading", "authenticated", "restarting", "reconnecting", "stale"].includes(workerStatus)
    ) {
        return {
            ...base,
            state: "reconnecting",
            label: "STO Reconnecting",
            detail: "The protected route is reconnecting. Messages will remain queued until it is ready.",
            protectedSession: true,
        };
    }

    return {
        ...base,
        state: "unavailable",
        label: "STO Unavailable",
        detail: "The protected WhatsApp route is not ready.",
        protectedSession: true,
    };
}
