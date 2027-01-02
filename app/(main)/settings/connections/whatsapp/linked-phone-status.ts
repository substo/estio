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
        workerReady?: boolean;
    } | null;
};

export type FriendlyLinkedPhoneStatus = {
    label: (typeof blocked)[LinkedPhoneBlock]["label"] | "Connected" | "Link interrupted" | "Preparing QR code" | "Finishing link" | "Scan required" | "Reconnecting" | "Not connected" | "Service unavailable";
    description: string;
    tone: "success" | "warning" | "neutral" | "error";
};

export function getFriendlyLinkedPhoneStatus(settings: LinkedPhoneStatusInput): FriendlyLinkedPhoneStatus {
    if (settings.linkedPhoneBlock === "iphone_offline" && settings.linkInterrupted) {
        return { label: "Link interrupted", description: "WhatsApp accepted the scan, but Estio could not save the login. Reopen Estio on your iPhone to get a new code.", tone: "warning" };
    }
    if (settings.linkedPhoneBlock) return linkedPhoneIssue(settings.linkedPhoneBlock);
    const session = settings.webBridgeSession;
    const diagnostics = settings.webBridgeDiagnostics;
    if (!diagnostics?.reachable) {
        return { label: "Service unavailable", description: "The connection service cannot be reached right now. Try again shortly.", tone: "error" };
    }
    if (settings.iphoneRouting && session?.status === "authenticated" && diagnostics.status !== "failed" && diagnostics.status !== "stale_worker") {
        return { label: "Finishing link", description: "WhatsApp accepted the scan. Return to Estio on your iPhone now. Keep it open until this page says Connected.", tone: "neutral" };
    }
    if (settings.iphoneRouting && !session?.qrCode && (diagnostics.status === "qr_required" || diagnostics.status === "starting" || session?.status === "qr") && diagnostics.status !== "stale_worker" && diagnostics.status !== "failed") {
        return { label: "Preparing QR code", description: "Keep Estio open on your iPhone. The new code will appear here automatically.", tone: "neutral" };
    }
    if (diagnostics.status === "stale_worker" || diagnostics.status === "starting") {
        return { label: "Reconnecting", description: "WhatsApp is restoring the saved phone connection.", tone: "warning" };
    }
    if (diagnostics.status === "qr_required" || session?.qrCode) {
        return { label: "Scan required", description: settings.iphoneRouting ? "Scan in WhatsApp, then return to Estio on your iPhone immediately." : "Scan the QR code below from Linked devices in WhatsApp.", tone: "warning" };
    }
    if (session?.status === "ready" && diagnostics.workerReady) {
        return { label: "Connected", description: "Your phone is linked and ready for WhatsApp conversations.", tone: "success" };
    }
    return { label: "Not connected", description: "Connect this location to WhatsApp by creating and scanning a QR code.", tone: "neutral" };
}

export function shouldRefreshLinkedPhone(settings: LinkedPhoneStatusInput) {
    if (settings.linkedPhoneBlock) return settings.linkedPhoneBlock === "iphone_offline" || Boolean(settings.automaticRouting);
    if (settings.automaticRouting || settings.iphoneRouting) return !(settings.webBridgeSession?.status === "ready" && settings.webBridgeDiagnostics?.workerReady);
    return ["starting", "qr", "authenticated", "restarting"].includes(settings.webBridgeSession?.status ?? "");
}
