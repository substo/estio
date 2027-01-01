import { acceptsRelayHost } from "@/lib/sms-relay/realm";
/**
 * POST /api/sms-relay/gateway/inbound
 *
 * Android: { from, to, body, received_at_ms, contact_name? }
 * Carrier pilot only: { event_id, from, to, body, received_at_ms }
 * Auth: Bearer <device_api_token>
 */

import { NextRequest, NextResponse } from "next/server";
import db from "@/lib/db";
import {
    extractDeviceFromAuthHeader,
    hashDeviceToken,
} from "@/lib/sms-relay/auth";
import { processCarrierInbound } from "@/lib/sms-relay/carrier-inbound";
import { isCarrierDevice } from "@/lib/sms-relay/carrier-pilot";
import { processSmsRelayInbound } from "@/lib/sms-relay/sync";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
    // 1. Authenticate device
    const authHeader = req.headers.get("authorization");
    const devicePayload = extractDeviceFromAuthHeader(authHeader);
    if (!devicePayload) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { deviceId, locationId } = devicePayload;

    try {
        // 2. Read raw body once so validation and parsing use the same payload.
        const rawBody = await req.text();

        // 3. Verify token hash against DB.
        // Inbound SMS uses the same paired-device Bearer token model as jobs,
        // heartbeat, and job-result endpoints.
        const rawToken = authHeader!.replace(/^Bearer\s+/i, "");
        const tokenHash = hashDeviceToken(rawToken);
        const device = await db.smsRelayDevice.findFirst({
            where: { id: deviceId, locationId, paired: true, deviceApiTokenHash: tokenHash },
            select: {
                id: true, locationId: true, platform: true, capabilities: true, phoneNumber: true,
                location: { select: { smsRelayEnabled: true, authRealm: true } },
            },
        });
        if (!device) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        // 4. Parse body
        let parsed: any;
        try {
            parsed = JSON.parse(rawBody);
        } catch {
            return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
        }

        if (device.platform === "ios") {
            if (!acceptsRelayHost(req, device.platform, device.location.authRealm)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            const result = await processCarrierInbound(device, tokenHash, parsed);
            if (result.status === "error") {
                return NextResponse.json({ error: result.reason }, { status: result.httpStatus });
            }
            return NextResponse.json({ status: result.status, message_id: result.messageId });
        }
        if (device.platform !== "android" || isCarrierDevice(device) || device.capabilities.includes("interactive_sms")) {
            return NextResponse.json({ error: "Inbound SMS unavailable" }, { status: 403 });
        }

        const { from, to, body: smsBody, received_at_ms, contact_name } = parsed ?? {};

        if (!from || !smsBody) {
            return NextResponse.json(
                { error: "Missing required fields: from, body" },
                { status: 400 }
            );
        }

        const receivedAt = received_at_ms
            ? new Date(Number(received_at_ms))
            : new Date();

        // 5. Process the inbound SMS
        const result = await processSmsRelayInbound({
            locationId,
            deviceId,
            from: String(from),
            to: String(to || ""),
            body: String(smsBody),
            receivedAt,
            contactName: contact_name ? String(contact_name) : null,
        });

        // 6. Update device heartbeat
        await (db as any).smsRelayDevice.update({
            where: { id: deviceId },
            data: { lastSeenAt: new Date(), status: "online" },
        }).catch(() => {});

        if (result.status === "error") {
            return NextResponse.json({ error: result.reason }, { status: 422 });
        }

        return NextResponse.json({ status: result.status, message_id: result.messageId });
    } catch {
        console.error("[SmsRelay] Inbound processing failed");
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
