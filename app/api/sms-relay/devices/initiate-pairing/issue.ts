import db from "@/lib/db";
import { generatePairCode } from "@/lib/sms-relay/auth";
import { pilotForLocation } from "@/lib/sms-relay/carrier-pilot";
import { pairingMode } from "@/lib/sms-relay/device-capabilities";
import type { Prisma } from "@prisma/client";

export type PilotConsent = { line: string; peer: string };

// Check again under the Location lock when redeeming a code. Multiple unexpired
// codes must never allow a pilot and another device to pair concurrently.
export async function pairingConflict(
    repository: Pick<Prisma.TransactionClient, "smsRelayDevice">,
    locationId: string,
    carrier: boolean,
) {
    return repository.smsRelayDevice.findFirst({
        where: {
            locationId,
            paired: true,
            ...(carrier ? {} : { capabilities: { has: "ios_carrier_sms" } }),
        },
        select: { id: true },
    });
}

export async function issuePairingCode(locationId: string, input: {
    label?: unknown;
    platform?: unknown;
    capabilities?: unknown;
    pilot?: PilotConsent;
}) {
    const mode = pairingMode(input.platform, input.capabilities);
    if (!mode) return { error: "Invalid phone type or capabilities.", status: 400 } as const;

    const platform = mode === "sms_relay" ? "android" : "ios";
    const iphoneEgress = platform === "ios" && Array.isArray(input.capabilities)
        && input.capabilities[1] === "whatsapp_egress";
    const pilot = mode === "ios_carrier_sms" ? pilotForLocation(locationId) : null;
    const location = await db.location.findUnique({ where: { id: locationId }, select: { authRealm: true, smsRelayEnabled: true } });
    if (!location || (location.authRealm === "substo" && mode !== "interactive_sms")) {
        return { error: "This app supports approval mode only.", status: 403 } as const;
    }
    if (mode === "ios_carrier_sms") {
        if (!pilot || pilot.line !== input.pilot?.line || pilot.peer !== input.pilot.peer) {
            return { error: "Check the pilot numbers in Settings and try again.", status: 403 } as const;
        }
        if (!location?.smsRelayEnabled) return { error: "Enable SMS Relay first.", status: 403 } as const;
    }
    if (await pairingConflict(db, locationId, Boolean(pilot))) {
        return { error: "Unlink the paired phone before switching to or from the carrier pilot.", status: 409 } as const;
    }

    const label = (typeof input.label === "string" && input.label.trim()) ||
        (platform === "ios" ? "iPhone" : "Android Device");
    const { pairCode, pairTokenHash } = generatePairCode();
    const pairExpiresAt = new Date(Date.now() + 600_000);
    const device = await db.$transaction(async tx => {
        // Only replace pending codes. Keep previously revoked devices for audit.
        await tx.smsRelayDevice.deleteMany({
            where: { locationId, paired: false, label, tunnelBinding: null, tunnelRevokedAt: null },
        });
        return tx.smsRelayDevice.create({
            data: {
                locationId, label, pairTokenHash, pairExpiresAt, platform,
                capabilities: [
                    mode,
                    ...(iphoneEgress ? ["whatsapp_egress"] : []),
                    ...(pilot ? [`peer:${pilot.peer}`] : []),
                ],
                phoneNumber: pilot?.line ?? null,
            },
            select: { id: true },
        });
    });

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "https://estio.co";
    const qrPayload = JSON.stringify({ baseUrl, pairCode, deviceId: device.id, expiresAt: pairExpiresAt.toISOString() });
    return { data: { pairCode, qrPayload, deviceId: device.id, expiresInSeconds: 600 } } as const;
}
