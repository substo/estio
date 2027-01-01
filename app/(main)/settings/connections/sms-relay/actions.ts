"use server";

import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";

/**
 * app/(main)/settings/connections/sms-relay/actions.ts
 *
 * Server actions for the SIM Relay settings page.
 */

import { auth } from "@clerk/nextjs/server";
import { getLocationContext } from "@/lib/auth/location-context";
import db from "@/lib/db";
import { issuePairingCode, type PilotConsent } from "@/app/api/sms-relay/devices/initiate-pairing/issue";
import { pilotForLocation } from "@/lib/sms-relay/carrier-pilot";
import { canBindWhatsApp } from "@/lib/sms-relay/egress";
import type { PairingMode } from "@/lib/sms-relay/device-capabilities";
import { requireSmsRelayPhoneNumber } from "@/lib/sms-relay/phone-number";
import { verifyUserIsLocationAdmin } from "@/lib/auth/permissions";
import { unlinkSmsRelayDevice } from "@/lib/sms-relay/unlink-device";
import { disconnectAndroidTrendsAccessBestEffort } from "@/lib/studio/trends/devices/android-disconnect";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SmsRelayDevice = {
    id: string;
    label: string;
    phoneNumber: string | null;
    platform: string;
    status: string;
    paired: boolean;
    capabilities: string[];
    canBindWhatsApp: boolean;
    appVersion: string | null;
    lastSeenAt: string | null;
    createdAt: string;
};

export type SmsRelayStats = {
    sent7d: number;
    received7d: number;
    failed7d: number;
    pending: number;
};

export type DeviceActivityStats = {
    sentToday: number;
    failedToday: number;
    queuedNow: number;
    lastMessageAt: string | null;
};

type SmsRelayLocation = Awaited<ReturnType<typeof getLocationContext>>;
function getSmsRelayLocation(options: { required: true }): Promise<NonNullable<SmsRelayLocation>>;
function getSmsRelayLocation(): Promise<SmsRelayLocation>;
async function getSmsRelayLocation({ required = false }: { required?: boolean } = {}) {
    const { userId } = await auth();
    if (!userId) throw new Error("Unauthorized");

    const location = await getLocationContext();
    if (!location && required) throw new Error("No location found");
    if (location && !await verifyUserIsLocationAdmin(userId, location.id)) {
        throw new Error("Unauthorized");
    }

    return location;
}

// ---------------------------------------------------------------------------
// List all devices for the current location
// ---------------------------------------------------------------------------

export async function getSmsRelayDevices(): Promise<SmsRelayDevice[]> {
    await assertCrmActionAllowed("settings/connections/sms-relay/actions.ts", "getSmsRelayDevices");
    const location = await getSmsRelayLocation();
    if (!location) return [];

    const devices = await db.smsRelayDevice.findMany({
        where: {
            locationId: location.id,
            tunnelRevokedAt: null,
            OR: [
                { paired: true },
                { paired: false, pairExpiresAt: { gt: new Date() } },
            ],
        },
        orderBy: { createdAt: "desc" },
        select: {
            id: true,
            label: true,
            phoneNumber: true,
            platform: true,
            status: true,
            paired: true,
            capabilities: true,
            deviceApiTokenHash: true,
            tunnelPublicKey: true,
            tunnelRevokedAt: true,
            appVersion: true,
            lastSeenAt: true,
            createdAt: true,
        },
    });

    return devices.map(({ deviceApiTokenHash, tunnelPublicKey, tunnelRevokedAt, ...d }) => ({
        ...d,
        canBindWhatsApp: canBindWhatsApp({ ...d, deviceApiTokenHash, tunnelPublicKey, tunnelRevokedAt }),
        ...(d.platform === "ios" && (!d.lastSeenAt ||
            Date.now() - d.lastSeenAt.getTime() > (d.capabilities.includes("ios_carrier_sms") ? 30_000 : 120_000))
            ? { status: "offline" } : {}),
        capabilities: d.capabilities.filter((value: string) => !value.startsWith("peer:")),
        lastSeenAt: d.lastSeenAt ? new Date(d.lastSeenAt).toISOString() : null,
        createdAt: new Date(d.createdAt).toISOString(),
    }));
}

// ---------------------------------------------------------------------------
// Authorize the same pairing modes as the public Settings API.
// ---------------------------------------------------------------------------

export async function initiatePairing(label: string, mode: PairingMode = "sms_relay", pilot?: PilotConsent, iphoneEgress = false) {
    await assertCrmActionAllowed("settings/connections/sms-relay/actions.ts", "initiatePairing");
    const location = await getSmsRelayLocation({ required: true });
    return issuePairingCode(location.id, {
        label,
        platform: mode === "sms_relay" ? "android" : "ios",
        capabilities: mode !== "sms_relay" && iphoneEgress === true ? [mode, "whatsapp_egress"] : [mode],
        pilot,
    });
}

// ---------------------------------------------------------------------------
// Update device label / phone number
// ---------------------------------------------------------------------------

export async function updateDevice(
    deviceId: string,
    data: { label?: string; phoneNumber?: string }
): Promise<void> {
    await assertCrmActionAllowed("settings/connections/sms-relay/actions.ts", "updateDevice");
    const location = await getSmsRelayLocation({ required: true });
    const normalizedPhoneNumber = typeof data.phoneNumber === "string" && data.phoneNumber.trim()
        ? requireSmsRelayPhoneNumber(data.phoneNumber)
        : null;

    const updated = await db.smsRelayDevice.updateMany({
        where: {
            id: deviceId,
            locationId: location.id,
            ...(typeof data.phoneNumber === "string" ? { NOT: { capabilities: { has: "ios_carrier_sms" } } } : {}),
        },
        data: {
            ...(data.label ? { label: data.label.trim() } : {}),
            ...(typeof data.phoneNumber === "string"
                ? { phoneNumber: normalizedPhoneNumber }
                : {}),
        },
    });
    if (!updated.count) throw new Error("Cannot change this device or its dedicated number.");
}

// ---------------------------------------------------------------------------
// Safely unlink a device while retaining immutable tunnel audit history
// ---------------------------------------------------------------------------

export async function unlinkDevice(deviceId: string): Promise<{ success: boolean; error?: string }> {
    await assertCrmActionAllowed("settings/connections/sms-relay/actions.ts", "unlinkDevice");
    try {
        const location = await getSmsRelayLocation({ required: true });
        const result = await db.$transaction((tx) => unlinkSmsRelayDevice(tx as any, {
            deviceId,
            locationId: location.id,
        }));
        if (result.found) await disconnectAndroidTrendsAccessBestEffort({ locationId: location.id, deviceId });
        return result.found
            ? { success: true }
            : { success: false, error: "Device not found" };
    } catch (error) {
        console.error("[SmsRelay] Safe unlink failed", error);
        return { success: false, error: "Unable to unlink the device safely" };
    }
}

// ---------------------------------------------------------------------------
// Aggregate stats for the settings page
// ---------------------------------------------------------------------------

export async function getSmsRelayStats(): Promise<SmsRelayStats> {
    await assertCrmActionAllowed("settings/connections/sms-relay/actions.ts", "getSmsRelayStats");
    const location = await getSmsRelayLocation();
    if (!location) return { sent7d: 0, received7d: 0, failed7d: 0, pending: 0 };

    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [sent7d, received7d, failed7d, pending] = await Promise.all([
        (db as any).smsRelayOutbox.count({
            where: { locationId: location.id, status: "sent", processedAt: { gte: since } },
        }),
        db.message.count({
            where: {
                conversation: { locationId: location.id },
                type: "SMS_RELAY",
                direction: "inbound",
                createdAt: { gte: since },
            },
        }),
        (db as any).smsRelayOutbox.count({
            where: {
                locationId: location.id,
                status: { in: ["dead", "failed"] },
                processedAt: { gte: since },
            },
        }),
        (db as any).smsRelayOutbox.count({
            where: {
                locationId: location.id,
                status: { in: ["pending", "processing"] },
            },
        }),
    ]);

    return { sent7d, received7d, failed7d, pending };
}

// ---------------------------------------------------------------------------
// Toggle SIM Relay enabled/disabled for the current location
// ---------------------------------------------------------------------------

export async function getSmsRelayToggle() {
    await assertCrmActionAllowed("settings/connections/sms-relay/actions.ts", "getSmsRelayToggle");
    const location = await getSmsRelayLocation();
    if (!location) return { enabled: false, pilot: null };

    const loc = await db.location.findUnique({
        where: { id: location.id },
        select: { smsRelayEnabled: true },
    });

    return { enabled: loc?.smsRelayEnabled ?? false, pilot: pilotForLocation(location.id) };
}

export async function toggleSmsRelay(enabled: boolean): Promise<boolean> {
    await assertCrmActionAllowed("settings/connections/sms-relay/actions.ts", "toggleSmsRelay");
    const location = await getSmsRelayLocation({ required: true });

    const updated = await db.location.update({
        where: { id: location.id },
        data: { smsRelayEnabled: enabled },
        select: { smsRelayEnabled: true },
    });

    return updated.smsRelayEnabled;
}

// ---------------------------------------------------------------------------
// Per-Device Activity Stats
// ---------------------------------------------------------------------------

export async function getDeviceActivityStats(deviceId: string): Promise<DeviceActivityStats> {
    await assertCrmActionAllowed("settings/connections/sms-relay/actions.ts", "getDeviceActivityStats");
    const location = await getSmsRelayLocation();
    if (!location) return { sentToday: 0, failedToday: 0, queuedNow: 0, lastMessageAt: null };

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const [sentToday, failedToday, queuedNow, lastMessage] = await Promise.all([
        (db as any).smsRelayOutbox.count({
            where: { deviceId, status: "sent", processedAt: { gte: startOfDay } },
        }),
        (db as any).smsRelayOutbox.count({
            where: { deviceId, status: { in: ["failed", "dead"] }, processedAt: { gte: startOfDay } },
        }),
        (db as any).smsRelayOutbox.count({
            where: { deviceId, status: { in: ["pending", "processing"] } },
        }),
        (db as any).smsRelayOutbox.findFirst({
            where: { deviceId, status: "sent" },
            orderBy: { processedAt: "desc" },
            select: { processedAt: true },
        }),
    ]);

    return {
        sentToday,
        failedToday,
        queuedNow,
        lastMessageAt: lastMessage?.processedAt ? new Date(lastMessage.processedAt).toISOString() : null,
    };
}
