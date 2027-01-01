import type { Prisma } from "@prisma/client";

/** Only these two capability sets can be issued to a Substo iPhone. */
export function approvalPhoneWhere(locationId: string, deviceId?: string): Prisma.SmsRelayDeviceWhereInput {
    return {
        locationId, id: deviceId, paired: true, platform: "ios", tunnelRevokedAt: null,
        deviceApiTokenHash: { not: null },
        OR: [
            { capabilities: { equals: ["interactive_sms"] } },
            { capabilities: { equals: ["interactive_sms", "whatsapp_egress"] } },
        ],
    };
}
