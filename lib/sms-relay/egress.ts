import { isDistributedDeviceTunnelPlacementEnabled } from "@/lib/device-tunnel/distributed-placement";
import { isDeviceTunnelRuntimeLeaseEnforcementEnabled } from "@/lib/device-tunnel/runtime-ownership";
import { createPublicKey } from "node:crypto";
import { matchesPairingCode } from "./device-capabilities";

export function validIPhoneTunnelKey(value: unknown): boolean {
    // CryptoKit exports the uncompressed P-256 point in a 91-byte DER SPKI.
    if (typeof value !== "string" || value.length !== 124) return false;
    try {
        const key = createPublicKey({ key: Buffer.from(value, "base64"), format: "der", type: "spki" });
        return key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1"
            && key.export({ format: "der", type: "spki" }).toString("base64") === value;
    } catch {
        return false;
    }
}

export function canBindWhatsApp(device: {
    platform: string; paired: boolean; capabilities: string[]; tunnelPublicKey: string | null;
    tunnelRevokedAt: Date | null; deviceApiTokenHash: string | null;
}): boolean {
    if (!device.paired || !device.deviceApiTokenHash || device.tunnelRevokedAt || !device.tunnelPublicKey ||
        !device.capabilities.includes("whatsapp_egress")) return false;
    if (device.platform === "android") return true;
    return validIPhoneTunnelKey(device.tunnelPublicKey) &&
        (matchesPairingCode(device, "interactive_sms", true) || matchesPairingCode(device, "ios_carrier_sms", true));
}

// An unselected iPhone cannot supply the ownership required by the distributed bridge.
export function requiresIPhoneGatewayScope(platform: string): boolean {
    return platform === "ios" && (isDistributedDeviceTunnelPlacementEnabled() || isDeviceTunnelRuntimeLeaseEnforcementEnabled());
}
