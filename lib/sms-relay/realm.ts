import { matchesPairingCode } from "./device-capabilities";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";

// Device requests have no Clerk session. Use the same first-party host lists
// as middleware. A tenant host may never redeem an iPhone code.
export function relayRealm(request: Request) {
    return resolveHostBrand(request.headers.get("host") ?? new URL(request.url).hostname, getHostBrandConfig());
}

export function acceptsRelayHost(request: Request, platform: string, realm: string) {
    const host = relayRealm(request);
    if (platform === "android") return host !== "substo" && realm === "estio";
    return platform === "ios" && host !== "tenant" && host === realm;
}

export function allowedRelayDevice(realm: string, device: { platform: string; capabilities: string[] }) {
    return realm !== "substo" || matchesPairingCode(device, "interactive_sms", device.capabilities.includes("whatsapp_egress"));
}
