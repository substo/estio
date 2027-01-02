import type { LinkedPhoneBlock } from "@/lib/whatsapp/linked-phone-route";

const blocked = {
    gateway_required: { label: "Gateway authorization needed", description: "The iPhone is assigned. An administrator must authorize its WhatsApp gateway before you can link it. Keep the existing pairing." },
    device_required: { label: "Phone assignment needed", description: "Choose an eligible phone in STO Secure Delivery before linking WhatsApp." },
    iphone_offline: { label: "Open Estio on iPhone", description: "Open Estio on your unlocked iPhone. This page checks the connection automatically." },
    phone_offline: { label: "Phone offline", description: "Reconnect the assigned phone to STO Secure Delivery, then check the connection here." },
    route_unknown: { label: "Route unavailable", description: "Estio could not verify the phone assignment. Check the connection again before linking." },
    service_offline: { label: "Service unavailable", description: "The WhatsApp connection service is offline. Check again when the service is available." },
} as const;

export function linkedPhoneIssue(reason: LinkedPhoneBlock) {
    return { ...blocked[reason], tone: "warning" as const };
}

type LinkedPhoneStatusInput = {
    savingLogin?: boolean;
    savedLogin?: boolean;
    activeRoute?: string | null;
    automaticRouting?: boolean;
    iphoneRouting?: boolean;
    linkInterrupted?: boolean;
    linkedPhoneBlock?: LinkedPhoneBlock | null;
    webBridgeSession?: {
        status?: string | null;
        qrCode?: string | null;
    } | null;
    webBridgeDiagnostics?: {
        reachable?: boolean;
        status?: string | null;
        workerStatus?: string | null;
        workerReady?: boolean;
    } | null;
};

export type FriendlyLinkedPhoneStatus = {
    label: (typeof blocked)[LinkedPhoneBlock]["label"] | "Connected" | "Saving login" | "Disconnected" | "Link interrupted" | "Preparing QR code" | "Finishing link" | "Scan required" | "Reconnecting" | "Not connected" | "Service unavailable";
    description: string;
    tone: "success" | "warning" | "neutral" | "error";
};

export function getFriendlyLinkedPhoneStatus(settings: LinkedPhoneStatusInput): FriendlyLinkedPhoneStatus {
    if (settings.linkedPhoneBlock === "iphone_offline" && settings.linkInterrupted) {
        return { label: "Link interrupted", description: "WhatsApp accepted the scan, but Estio could not save the login. Reopen Estio on your iPhone to get a new code.", tone: "warning" };
    }
    if (settings.automaticRouting && settings.linkedPhoneBlock === "route_unknown") {
        return { label: "Reconnecting", description: "Waiting for an available network. This page checks again automatically.", tone: "neutral" };
    }
    if (settings.linkedPhoneBlock) return linkedPhoneIssue(settings.linkedPhoneBlock);
    const session = settings.webBridgeSession;
    const diagnostics = settings.webBridgeDiagnostics;
    if (!diagnostics?.reachable) {
        return { label: "Service unavailable", description: "The connection service cannot be reached right now. Try again shortly.", tone: "error" };
    }
    if (session?.status === "ready" && diagnostics.workerReady && (!diagnostics.status || diagnostics.status === "healthy")) {
        const description = settings.iphoneRouting
            ? "Keep Estio open on your iPhone. It provides the network connection."
            : settings.automaticRouting
                ? "You can close the Estio app on your phone. The connection switches networks automatically."
                : "Your phone is linked and ready for WhatsApp conversations.";
        return { label: "Connected", description, tone: "success" };
    }
    if (session?.qrCode) {
        return { label: "Scan required", description: settings.iphoneRouting
            ? "Scan in WhatsApp, then return to Estio on your iPhone."
            : "Scan the code in WhatsApp. This page updates automatically.", tone: "neutral" };
    }
    if (settings.savedLogin && session?.status === "disconnected") {
        return { label: "Disconnected", description: "Reconnect with the saved login.", tone: "neutral" };
    }
    if (settings.savedLogin) {
        return { label: "Reconnecting", description: "Restoring your saved WhatsApp login. You can leave this page.", tone: "neutral" };
    }
    if (settings.savingLogin || diagnostics.workerStatus === "checkpointing") {
        return { label: "Saving login", description: settings.iphoneRouting
            ? "Keep Estio open on your iPhone while we save the login."
            : "Scan accepted. Saving your login securely.", tone: "neutral" };
    }
    if (session?.status === "authenticated" && diagnostics.status !== "failed" && diagnostics.status !== "stale_worker") {
        return { label: "Finishing link", description: settings.iphoneRouting
            ? "Scan accepted. Return to Estio on your iPhone and keep it open."
            : "Scan accepted. WhatsApp is finishing the connection. You can leave the phone app.", tone: "neutral" };
    }
    if (diagnostics.status === "stale_worker" || diagnostics.status === "app_webhook_failed" || session?.status === "restarting") {
        return { label: "Reconnecting", description: "Checking the WhatsApp connection again.", tone: "warning" };
    }
    if (diagnostics.status === "qr_required" || diagnostics.status === "starting" || session?.status === "qr" || session?.status === "starting") {
        return { label: "Preparing QR code", description: settings.iphoneRouting
            ? "Keep Estio open on your iPhone until the code appears."
            : "The code will appear here automatically.", tone: "neutral" };
    }
    return { label: "Not connected", description: "Connect this location to WhatsApp.", tone: "neutral" };
}

export function shouldRefreshLinkedPhone(settings: LinkedPhoneStatusInput) {
    return settings.linkedPhoneBlock !== "gateway_required" && settings.linkedPhoneBlock !== "device_required";
}

export function linkedPhoneRefreshMs(settings: LinkedPhoneStatusInput) {
    if (settings.linkedPhoneBlock) return 5000;
    const label = getFriendlyLinkedPhoneStatus(settings).label;
    if (label === "Connected" || label === "Disconnected" || label === "Not connected") return 15000;
    return label === "Service unavailable" ? 5000 : 1500;
}
