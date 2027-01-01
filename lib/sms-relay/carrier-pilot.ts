import { matchesPairingCode } from "./device-capabilities";

// Device possession alone must never opt a Location into remote SIM access.
// A single, operator-configured test pair keeps the pilot off by default.
type Pilot = { line: string; peer: string };
type Device = { id: string; locationId: string; platform: string; capabilities: string[]; phoneNumber: string | null };

export function pilotForLocation(locationId: string): Pilot | null {
    if (!locationId || process.env.SIMRELAY_IOS_LOCATION_ID !== locationId) return null;
    const line = process.env.SIMRELAY_IOS_LINE || "";
    const peer = process.env.SIMRELAY_IOS_PEER || "";
    const international = /^\+[1-9]\d{7,14}$/;
    if (line === peer || !international.test(line) || !international.test(peer)) return null;
    return { line, peer };
}

export function isCarrierDevice(device: Pick<Device, "capabilities">): boolean {
    return device.capabilities.includes("ios_carrier_sms");
}

export function carrierPilot(device: Device): Pilot | null {
    const pilot = pilotForLocation(device.locationId);
    return pilot && device.platform === "ios" && device.phoneNumber === pilot.line
        && matchesPairingCode(device, "ios_carrier_sms", device.capabilities.includes("whatsapp_egress"))
        && device.capabilities.includes("peer:" + pilot.peer) ? pilot : null;
}

export function carrierRoute(devices: (Device & {lastSeenAt: Date | null; status: string})[], phone: string, now = Date.now()) {
    const [device] = devices;
    if (!device || devices.length !== 1 || device.status !== "online" || !device.lastSeenAt) return null;
    const age = now - device.lastSeenAt.getTime();
    const pilot = carrierPilot(device);
    if (!pilot || phone !== pilot.peer || !(age >= 0 && age <= 30_000)) return null;
    return { deviceId: device.id, line: pilot.line };
}
