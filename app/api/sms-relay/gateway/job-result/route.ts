import { NextRequest, NextResponse } from "next/server";
import db from "@/lib/db";
import { carrierPilot, isCarrierDevice } from "@/lib/sms-relay/carrier-pilot";
import { gatewayDevice, markSmsRelayOutboxResult, type RelayResult } from "@/lib/sms-relay/outbox";
import { publishConversationRealtimeEvent } from "@/lib/realtime/conversation-events";

export const dynamic = "force-dynamic";

const VALID_RESULTS: RelayResult[] = ["sent", "failed", "cancelled", "unknown"];

export async function POST(req: NextRequest) {
    try {
        const device = await gatewayDevice(req.headers.get("authorization"));
        if (!device) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        if (isCarrierDevice(device) && (!carrierPilot(device) ||
            !device.location.smsRelayEnabled || device.location.authRealm !== "estio")) {
            return NextResponse.json({ error: "Carrier pilot is disabled" }, { status: 403 });
        }
        const { job_id, attempt_id, result, error_message } = await req.json().catch(() => null) ?? {};
        if (typeof job_id !== "string" || !job_id || !VALID_RESULTS.includes(result) ||
            (attempt_id !== undefined && typeof attempt_id !== "string")) {
            return NextResponse.json({ error: "Invalid job result" }, { status: 400 });
        }

        const outcome = await markSmsRelayOutboxResult({
            outboxId: job_id, deviceId: device.id, device, attemptId: attempt_id, result,
            errorMessage: typeof error_message === "string" ? error_message.slice(0, 500) : null,
        });
        if (!outcome) return NextResponse.json({ error: "Job or attempt not found" }, { status: 404 });

        if (outcome.event) {
            const { conversationId, messageId, messageStatus } = outcome.event;
            await publishConversationRealtimeEvent({
                locationId: device.locationId, conversationId, type: "message.status",
                payload: {
                    channel: "sms_relay", messageId, status: messageStatus,
                    deviceId: device.id, outboxStatus: outcome.status,
                },
            }).catch(() => console.warn("[SmsRelay] Failed to publish job-result SSE"));
        }
        if (!isCarrierDevice(device)) await db.smsRelayDevice.updateMany({
            where: device.where, data: { lastSeenAt: new Date(), status: "online" },
        }).catch(() => {});
        return NextResponse.json({ status: "ok", outboxStatus: outcome.status });
    } catch {
        return NextResponse.json({ error: "Result unavailable" }, { status: 500 });
    }
}
