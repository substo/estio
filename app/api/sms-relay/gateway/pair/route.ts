import { acceptsRelayHost, allowedRelayDevice } from "@/lib/sms-relay/realm";
import { NextRequest, NextResponse } from "next/server";
import db from "@/lib/db";
import { hashPairCode, generateDeviceToken, hashDeviceToken } from "@/lib/sms-relay/auth";
import { validIPhoneTunnelKey } from "@/lib/sms-relay/egress";
import { validateTunnelPublicKey } from "@/lib/device-tunnel/auth";
import { normalizeSmsRelayPhoneNumber } from "@/lib/sms-relay/phone-number";
import { carrierPilot } from "@/lib/sms-relay/carrier-pilot";
import {
    acceptedSmsRelayCapabilities,
    matchesPairingCode,
    pairingMode,
} from "@/lib/sms-relay/device-capabilities";
import { pairingConflict } from "../../devices/initiate-pairing/issue";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
    try {
        const {
            pair_code, device_push_token, device_label, phone_number, tunnel_public_key,
            app_version, capabilities, platform,
        } = await req.json().catch(() => null) ?? {};

        if (!pair_code || typeof pair_code !== "string") {
            return NextResponse.json({ error: "Missing pair_code" }, { status: 400 });
        }

        const mode = pairingMode(platform, capabilities);
        if (!mode) return NextResponse.json({ error: "Invalid platform or capabilities" }, { status: 400 });
        const tunnelPublicKey = typeof tunnel_public_key === "string" ? tunnel_public_key.trim() : "";
        const iphoneEgress = mode !== "sms_relay" && capabilities[1] === "whatsapp_egress";
        const invalidKey = mode === "sms_relay"
            ? tunnelPublicKey && !validateTunnelPublicKey(tunnelPublicKey)
            : iphoneEgress ? !validIPhoneTunnelKey(tunnel_public_key) : tunnel_public_key != null;
        if (invalidKey) {
            return NextResponse.json({ error: "Invalid tunnel public key" }, { status: 400 });
        }

        const pairTokenHash = hashPairCode(pair_code);
        const device = await db.smsRelayDevice.findFirst({
            where: { pairTokenHash, paired: false, pairExpiresAt: { gt: new Date() }, tunnelRevokedAt: null },
        });
        if (!device) return NextResponse.json({ error: "Invalid or expired pair code" }, { status: 401 });
        if (!matchesPairingCode(device, mode, iphoneEgress)) {
            return NextResponse.json({ error: "Check the phone type, SMS mode and WhatsApp Web option for this code." }, { status: 403 });
        }

        const pilot = mode === "ios_carrier_sms" ? carrierPilot(device) : null;
        const detectedPhoneNumber = normalizeSmsRelayPhoneNumber(phone_number);
        if (mode === "ios_carrier_sms" && (!pilot || (phone_number != null && detectedPhoneNumber !== pilot.line))) {
            return NextResponse.json({ error: "Carrier pilot configuration mismatch" }, { status: 403 });
        }
        const accepted = mode === "sms_relay" ? acceptedSmsRelayCapabilities({
            platform: "android",
            requestedCapabilities: capabilities,
            hasValidTunnelPublicKey: Boolean(tunnelPublicKey),
        }) : device.capabilities.filter(c => !c.startsWith("peer:"));
        const egress = accepted.includes("whatsapp_egress");
        const rawToken = generateDeviceToken(device.id, device.locationId);

        return await db.$transaction(async tx => {
            // Serialize *all* redemptions here, including Android codes issued before the pilot.
            const [location] = await tx.$queryRaw<{ smsRelayEnabled: boolean; authRealm: string }[]>`
                SELECT "smsRelayEnabled", "authRealm" FROM "Location" WHERE id = ${device.locationId} FOR UPDATE
            `;
            if (!location || !acceptsRelayHost(req, device.platform, location.authRealm) ||
                !allowedRelayDevice(location.authRealm, device)) {
                return NextResponse.json({ error: "Use the app for this pairing code." }, { status: 403 });
            }
            if (pilot && !location.smsRelayEnabled) {
                return NextResponse.json({ error: "SMS Relay is disabled" }, { status: 403 });
            }
            if (await pairingConflict(tx, device.locationId, Boolean(pilot))) {
                return NextResponse.json({ error: "Carrier pilot requires a dedicated Location" }, { status: 409 });
            }

            const paired = await tx.smsRelayDevice.updateMany({
                where: {
                    id: device.id, locationId: device.locationId, paired: false, pairTokenHash,
                    pairExpiresAt: { gt: new Date() }, tunnelRevokedAt: null,
                    platform: device.platform, capabilities: { equals: device.capabilities },
                    ...(pilot ? { phoneNumber: pilot.line } : {}),
                },
                data: {
                    paired: true,
                    pairTokenHash: null,
                    pairExpiresAt: null,
                    pairAttemptCount: 0,
                    deviceApiTokenHash: hashDeviceToken(rawToken),
                    devicePushToken: device_push_token ?? null,
                    label: device_label ?? device.label,
                    phoneNumber: pilot?.line ?? detectedPhoneNumber ?? device.phoneNumber,
                    capabilities: mode === "sms_relay" ? accepted : device.capabilities,
                    appVersion: typeof app_version === "string" ? app_version.trim().slice(0, 64) || null : null,
                    tunnelPublicKey: egress ? tunnelPublicKey : null,
                    ...(egress ? { tunnelCredentialVersion: { increment: 1 } } : {}),
                    status: pilot ? "offline" : "online",
                    lastSeenAt: pilot ? null : new Date(),
                },
            });
            if (!paired.count) {
                return NextResponse.json({ error: "Pair code was already used or expired" }, { status: 409 });
            }
            return NextResponse.json({
                device_api_token: rawToken,
                device_id: device.id,
                location_id: device.locationId,
                capabilities: accepted,
                tunnel_enabled: egress,
                ...(pilot ? { carrier_line: pilot.line, carrier_peer: pilot.peer } : {}),
            }, { headers: { "Cache-Control": "private, no-store" } });
        });
    } catch {
        console.error("[SmsRelay] Pairing failed");
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
