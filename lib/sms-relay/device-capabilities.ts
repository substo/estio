export type SmsRelayPlatform = "android" | "ios";

export function normalizeSmsRelayPlatform(value: unknown): SmsRelayPlatform {
    return String(value || "").trim().toLowerCase() === "ios" ? "ios" : "android";
}

export function acceptedSmsRelayCapabilities(input: {
    platform: SmsRelayPlatform;
    requestedCapabilities: unknown;
    hasValidTunnelPublicKey: boolean;
}): string[] {
    const requested = Array.isArray(input.requestedCapabilities)
        ? input.requestedCapabilities.map((item) => String(item || "").trim()).filter(Boolean)
        : [];

    if (input.platform === "ios") {
        // A client request alone can never grant the carrier pilot.
        return ["interactive_sms"];
    }

    return Array.from(new Set([
        "sms_relay",
        ...(input.hasValidTunnelPublicKey && requested.includes("whatsapp_egress")
            ? ["whatsapp_egress"]
            : []),
    ]));
}

export type PairingMode = "sms_relay" | "interactive_sms" | "ios_carrier_sms";

export function pairingMode(platform: unknown, capabilities: unknown): PairingMode | null {
    if (platform === "ios") {
        if (!Array.isArray(capabilities) || capabilities.length !== 1) return null;
        const mode = capabilities[0];
        return mode === "interactive_sms" || mode === "ios_carrier_sms" ? mode : null;
    }
    // Older Android builds omit both fields. Egress still requires a valid key.
    if (platform !== undefined && platform !== "android") return null;
    if (capabilities !== undefined && (!Array.isArray(capabilities) ||
        !capabilities.every(c => c === "sms_relay" || c === "whatsapp_egress"))) return null;
    return "sms_relay";
}

export function matchesPairingCode(
    device: { platform: string; capabilities: string[] },
    mode: PairingMode,
): boolean {
    return device.platform === (mode === "sms_relay" ? "android" : "ios")
        && device.capabilities.includes(mode)
        && device.capabilities.every(c => c === mode || (mode === "ios_carrier_sms" && c.startsWith("peer:")));
}
