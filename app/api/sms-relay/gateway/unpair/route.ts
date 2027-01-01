import { acceptsRelayHost } from "@/lib/sms-relay/realm";
import { NextRequest, NextResponse } from "next/server";
import db from "@/lib/db";
import { extractDeviceFromAuthHeader, hashDeviceToken } from "@/lib/sms-relay/auth";
import { unlinkSmsRelayDevice } from "@/lib/sms-relay/unlink-device";
import { disconnectAndroidTrendsAccessBestEffort } from "@/lib/studio/trends/devices/android-disconnect";
import { clearWhatsAppWebBridgeSession } from "@/lib/whatsapp/web-bridge";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
    const header = req.headers.get("authorization");
    const payload = header?.startsWith("Bearer ") && extractDeviceFromAuthHeader(header);
    if (!payload || !header) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // Never use a request body to choose the device. Allow revocation even after the pilot ends.
    const { deviceId, locationId } = payload;
    const tokenHash = hashDeviceToken(header.slice(7));
    try {
        const result = await db.$transaction(async tx => {
            const [device] = await tx.$queryRaw<{ platform: string; authRealm: string }[]>`
                SELECT platform, (SELECT "authRealm" FROM "Location" WHERE id = "SmsRelayDevice"."locationId") AS "authRealm"
                FROM "SmsRelayDevice"
                WHERE id = ${deviceId} AND "locationId" = ${locationId} AND paired
                  AND "deviceApiTokenHash" = ${tokenHash} FOR UPDATE
            `;
            if (!device || !acceptsRelayHost(req, device.platform, device.authRealm)) return null;
            return { platform: device.platform, ...await unlinkSmsRelayDevice(tx, { deviceId, locationId }) };
        });
        if (!result?.found) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        if (result.platform === "android") await disconnectAndroidTrendsAccessBestEffort({ deviceId, locationId });
        if (result.retainedForAudit) {
            try {
                await clearWhatsAppWebBridgeSession(locationId, deviceId);
            } catch {
                console.warn("[SmsRelay] Unpaired device requires WhatsApp worker cleanup");
            }
        }
        return NextResponse.json({ success: true, status: "ok" });
    } catch {
        console.error("[SmsRelay] Device unpair failed");
        return NextResponse.json({ error: "Unable to unpair safely" }, { status: 500 });
    }
}
