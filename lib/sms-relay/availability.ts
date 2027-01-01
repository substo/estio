import { carrierRoute, isCarrierDevice } from "./carrier-pilot";
import db from "@/lib/db";

export type SmsRelayAvailabilityReason =
    | "missing_phone"
    | "masked_phone"
    | "invalid_phone"
    | "sms_relay_disabled"
    | "sms_relay_not_paired"
    | "sms_relay_offline";

export type SmsRelayAvailability = {
    carrierLine?: string;
    available: boolean;
    reason: SmsRelayAvailabilityReason | null;
    label: string | null;
    deviceId: string | null;
};

export function deriveSmsRelayAvailability(input: {
    smsRelayEnabled?: boolean | null;
    contactPhone?: string | null;
    device?: {
        id?: string | null;
        paired?: boolean | null;
        status?: string | null;
        capabilities?: string[] | null;
    } | null;
}): SmsRelayAvailability {
    const phone = String(input.contactPhone || "").trim();
    const digits = phone.replace(/\D/g, "");
    if (!phone) {
        return {
            available: false,
            reason: "missing_phone",
            label: "Contact does not have a phone number.",
            deviceId: null,
        };
    }
    if (phone.includes("*")) {
        return {
            available: false,
            reason: "masked_phone",
            label: "Contact phone number is masked.",
            deviceId: null,
        };
    }
    if (digits.length < 7) {
        return {
            available: false,
            reason: "invalid_phone",
            label: "Contact phone number is invalid or too short.",
            deviceId: null,
        };
    }
    if (!input.smsRelayEnabled) {
        return {
            available: false,
            reason: "sms_relay_disabled",
            label: "Device SMS is disabled for this location.",
            deviceId: null,
        };
    }

    const device = input.device || null;
    if (!device?.paired) {
        return {
            available: false,
            reason: "sms_relay_not_paired",
            label: "No paired SMS device is available.",
            deviceId: null,
        };
    }
    if (String(device.status || "").toLowerCase() !== "online") {
        return {
            available: false,
            reason: "sms_relay_offline",
            label: "SMS device is offline.",
            deviceId: device.id || null,
        };
    }

    return {
        available: true,
        reason: null,
        label: null,
        deviceId: device.id || null,
    };
}

export async function resolveSmsRelayAvailabilityForLocation(input: {
    locationId: string;
    smsRelayEnabled?: boolean | null;
    contactPhone?: string | null;
}): Promise<SmsRelayAvailability> {
    const devices = await db.smsRelayDevice.findMany({
        where: {
            locationId: input.locationId,
            paired: true,
            capabilities: { hasSome: ["sms_relay", "interactive_sms", "ios_carrier_sms"] },
        },
        orderBy: { lastSeenAt: "desc" },
        select: { id: true, status: true, paired: true, capabilities: true, platform: true, locationId: true, phoneNumber: true, lastSeenAt: true },
    });

    if (devices.some(isCarrierDevice)) {
        const route = carrierRoute(devices, input.contactPhone || "");
        if (!input.smsRelayEnabled || !route) {
            return { available: false, deviceId: null, reason: "sms_relay_offline",
                label: "Check the paired iPhone, the approved recipient and Device SMS settings." };
        }
        return { available: true, reason: null, deviceId: route.deviceId, carrierLine: route.line,
            label: "iPhone SMS · " + route.line };
    }
    const [device] = devices;
    return deriveSmsRelayAvailability({
        smsRelayEnabled: input.smsRelayEnabled,
        contactPhone: input.contactPhone,
        device,
    });
}
