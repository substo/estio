/**
 * GET /api/sms-relay/gateway/jobs
 *
 * Polled by the Android companion app (every ~15s) to fetch pending outbound
 * SMS jobs. Returns up to `limit` queued jobs and marks them as "processing"
 * so they aren't double-served.
 *
 * Auth: Bearer <device_api_token> (JWT verified against SMS_RELAY_JWT_SECRET)
 */

import { NextRequest, NextResponse } from "next/server";
import db from "@/lib/db";
import { checkSmsRelayClaim, smsOutreachRelations } from "@/lib/sms-relay/outbox";
import { extractDeviceFromAuthHeader, hashDeviceToken } from "@/lib/sms-relay/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
    // 1. Authenticate device
    const authHeader = req.headers.get("authorization");
    const devicePayload = extractDeviceFromAuthHeader(authHeader);
    if (!devicePayload) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { deviceId, locationId } = devicePayload;
    const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") || 20), 50);

    try {
        // 2. Verify device token hash matches DB (prevents revoked tokens)
        const rawToken = authHeader!.replace(/^Bearer\s+/i, "");
        const tokenHash = hashDeviceToken(rawToken);

        const device = await (db as any).smsRelayDevice.findFirst({
            where: {
                id: deviceId,
                locationId,
                paired: true,
                deviceApiTokenHash: tokenHash,
            },
            select: { id: true, locationId: true },
        });

        if (!device) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        // 3. Update heartbeat
        await (db as any).smsRelayDevice.update({
            where: { id: deviceId },
            data: { lastSeenAt: new Date(), status: "online" },
        });

        // 4. Fetch pending jobs for this device
        const jobs = await db.smsRelayOutbox.findMany({
            where: { deviceId, locationId, status: "processing" },
            orderBy: { scheduledAt: "asc" },
            take: limit,
            include: smsOutreachRelations,
        });
        const formattedJobs = [];
        for (const job of jobs) {
            if (await checkSmsRelayClaim(job)) continue;
            const claim = await db.smsRelayOutbox.updateMany({
                where: {
                    id: job.id, deviceId, locationId, status: "processing", lockedBy: job.lockedBy, lockedAt: job.lockedAt,
                    device: { paired: true, locationId, deviceApiTokenHash: tokenHash },
                    conversation: { locationId, contactId: job.conversation.contactId, deletedAt: null, archivedAt: null },
                    message: { conversationId: job.conversationId, status: "pending" },
                },
                data: { status: "dispatch_accepted", lockedAt: new Date() },
            });
            if (claim.count) formattedJobs.push({
                job_id: job.id, to: job.toNumber, body: job.body,
                conversation_id: job.conversationId, message_id: job.messageId,
            });
        }

        return NextResponse.json(formattedJobs);
    } catch (error: any) {
        console.error("[SmsRelay] Jobs fetch error:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
