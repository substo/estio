import { acceptsRelayHost, allowedRelayDevice } from "@/lib/sms-relay/realm";
/**
 * Only processing jobs are safe to reclaim. After handoff, even an Android
 * "failed" can mean that sending succeeded and posting the ACK failed.
 */
import { publishConversationRealtimeEvent } from "@/lib/realtime/conversation-events";
import type { Prisma } from "@prisma/client";
import { extractDeviceFromAuthHeader, hashDeviceToken } from "./auth";
import { carrierPilot, isCarrierDevice } from "./carrier-pilot";
import { randomUUID } from "crypto";
import db from "@/lib/db";
import { outreachHoldReason } from "@/lib/conversations/outreach-guard";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const CARRIER_MAX_AGE_MS = 5 * 60_000;
const CARRIER_SOURCE = "sms_relay_iphone";
const UNCONFIRMED = "Phone did not confirm delivery. Check the phone before retrying.";

const STALE_LOCK_MS = Math.max(
    Number(process.env.SMS_RELAY_OUTBOX_STALE_LOCK_MS || 5 * 60 * 1000), // 5 min
    60_000
);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SmsRelayOutboxOutcome = "success" | "failed" | "dead" | "skipped" | "cancelled";

export type SmsRelayOutboxResult = {
    outcome: SmsRelayOutboxOutcome;
    requeueDelayMs?: number;
    error?: string;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildIdempotencyKey(locationId: string, messageId: string): string {
    return `sms-relay:${locationId}:${messageId}`;
}

// ---------------------------------------------------------------------------
// Enqueue (create outbox row)
// ---------------------------------------------------------------------------

export async function enqueueSmsRelayOutbox(args: {
    locationId: string;
    conversationId: string;
    messageId: string;
    deviceId: string;
    toNumber: string;
    body: string;
    scheduledAt?: Date;
}) {
    const idempotencyKey = buildIdempotencyKey(args.locationId, args.messageId);

    return db.smsRelayOutbox.upsert({
        where: { idempotencyKey },
        create: {
            locationId: args.locationId,
            conversationId: args.conversationId,
            messageId: args.messageId,
            deviceId: args.deviceId,
            toNumber: args.toNumber,
            body: args.body,
            scheduledAt: args.scheduledAt ?? new Date(),
            idempotencyKey,
        },
        // A replay of enqueue must never reopen a handed-off job.
        update: {},
    });
}

// ---------------------------------------------------------------------------
// List due jobs (for cron → BullMQ enqueue)
// ---------------------------------------------------------------------------

export async function listDueSmsRelayOutboxIds(limit = 200): Promise<string[]> {
    const rows = await db.smsRelayOutbox.findMany({
        where: {
            status: { in: ["pending", "failed"] },
            scheduledAt: { lte: new Date() },
        },
        orderBy: [{ scheduledAt: "asc" }],
        take: Math.max(1, Math.min(Number(limit), 500)),
        select: { id: true },
    });
    return rows.map(r => r.id);
}

// ---------------------------------------------------------------------------
// Stale lock recovery
// ---------------------------------------------------------------------------

export async function recoverStaleSmsRelayOutboxLocks(): Promise<number> {
    const staleBefore = new Date(Date.now() - STALE_LOCK_MS);
    const stale = { status: "dispatch_accepted", lockedAt: { lt: staleBefore } };
    const uncertain = await db.smsRelayOutbox.findMany({
        where: stale, select: { id: true, messageId: true, conversationId: true, locationId: true },
    });
    for (const row of uncertain) {
        const changed = await db.$transaction(async tx => {
            const updated = await tx.smsRelayOutbox.updateMany({
                where: { ...row, ...stale },
                // Keep the attempt for a delayed ACK. Only an explicit result sets processedAt.
                data: { status: "delivery_unconfirmed", lastError: UNCONFIRMED },
            });
            if (!updated.count) return false;
            const message = await tx.message.updateMany({
                where: { id: row.messageId, conversationId: row.conversationId, status: "pending",
                    conversation: { locationId: row.locationId } },
                data: { status: "delivery_unconfirmed" },
            });
            return message.count === 1;
        });
        if (changed) await publishConversationRealtimeEvent({
            locationId: row.locationId, conversationId: row.conversationId, type: "message.status",
            payload: { messageId: row.messageId, channel: "sms_relay", status: "delivery_unconfirmed",
                outboxStatus: "delivery_unconfirmed" },
        }).catch(() => console.warn("[SmsRelay] Unconfirmed status event unavailable"));
    }
    const result = await db.smsRelayOutbox.updateMany({
        where: { status: "processing", lockedAt: { lt: staleBefore } },
        data: { status: "failed", lockedAt: null, lockedBy: null, scheduledAt: new Date(),
            lastError: "Recovered stale processing lock; re-queued." },
    });
    return result.count;
}

export const smsOutreachRelations = {
    conversation: { select: { contactId: true } },
    message: { select: { createdAt: true, conversationId: true, direction: true, userId: true, clientMessageId: true, source: true } },
} as const;

// Check both when the worker claims a retry and when the paired phone asks
// for the payload. A processing row can wait in the database between the two.
type RelayClaim = Prisma.SmsRelayOutboxGetPayload<{ include: typeof smsOutreachRelations }>;

async function relayHold(row: RelayClaim) {
    const { message } = row;
    const scheduled = message.clientMessageId?.startsWith("scheduled_");
    const fallback = message.clientMessageId?.startsWith("smsfallback_") || message.source === "sms_relay_whatsapp_fallback";
    const manualApproval = !scheduled && !fallback && message.source === "sms_relay" &&
        /^cmid_[a-zA-Z0-9_-]{1,100}$/.test(message.clientMessageId ?? "") && row.idempotencyKey.startsWith("iphone:");
    const context = {
        ...(manualApproval && message.userId ? { substoApprovalDeviceId: row.deviceId } : {}),
        locationId: row.locationId, conversationId: row.conversationId, contactId: row.conversation.contactId,
        expectedPhone: row.toNumber, body: row.body, delivery: true, automated: scheduled,
        actorUserId: scheduled || fallback || message.source === CARRIER_SOURCE ? message.userId : message.userId ?? undefined,
    };
    let hold = message.conversationId !== row.conversationId || message.direction !== "outbound"
        ? "SMS recipient changed." : await outreachHoldReason({ ...context, channel: "sms" });
    if (!hold && fallback) {
        hold = await outreachHoldReason({ ...context, channel: "whatsapp" });
    }
    return hold;
}

export async function checkSmsRelayClaim(row: RelayClaim) {
    const hold = await relayHold(row);
    if (!hold) return null;
    await cancelProcessing(row, hold);
    return hold;
}

async function cancelProcessing(row: RelayClaim, reason: string) {
    await db.$transaction(async tx => {
        const updated = await tx.smsRelayOutbox.updateMany({
            where: { id: row.id, locationId: row.locationId, status: "processing", lockedAt: row.lockedAt, lockedBy: row.lockedBy },
            data: { status: "cancelled", lastError: reason, processedAt: new Date(), lockedAt: null, lockedBy: null },
        });
        if (updated.count) await tx.message.updateMany({
            where: { id: row.messageId, conversationId: row.conversationId, conversation: { locationId: row.locationId }, status: "pending" },
            data: { status: "failed" },
        });
    });
}

// ---------------------------------------------------------------------------
// Process a single outbox job
// (called by BullMQ before the device polls)
// This function is responsible for locking the row and marking it as
// "processing" so the gateway /jobs endpoint can pick it up.
// ---------------------------------------------------------------------------

export async function processSmsRelayOutboxJob(args: {
    outboxId: string;
    workerId?: string;
}): Promise<SmsRelayOutboxResult> {
    const outboxId = String(args.outboxId || "").trim();
    if (!outboxId) return { outcome: "skipped", error: "Missing outbox id." };

    const now = new Date();
    const workerId = args.workerId || `sms-relay:${randomUUID()}`;

    // Atomic lock claim
    const lockClaim = await db.smsRelayOutbox.updateMany({
        where: {
            id: outboxId,
            status: { in: ["pending", "failed"] },
            scheduledAt: { lte: now },
        },
        data: {
            status: "processing",
            lockedAt: now,
            lockedBy: workerId,
        },
    });

    if (!lockClaim.count) {
        return { outcome: "skipped" };
    }

    const row = await db.smsRelayOutbox.findUnique({
        where: { id: outboxId },
        include: { device: true, ...smsOutreachRelations },
    });

    if (!row) return { outcome: "skipped", error: "Outbox row no longer exists." };

    if (row.status !== "processing" || row.lockedBy !== workerId) return { outcome: "skipped" };
    const hold = await checkSmsRelayClaim(row);
    if (hold) return { outcome: "cancelled", error: hold };

    const expired = row.message.source === CARRIER_SOURCE &&
        (row.attemptCount !== 0 || row.message.createdAt.getTime() + CARRIER_MAX_AGE_MS <= Date.now());
    if (!row.device.paired || row.device.locationId !== row.locationId || expired) {
        const error = expired ? "Carrier job expired." : "Device not paired.";
        await cancelProcessing(row, error);
        return { outcome: "cancelled", error };
    }

    return { outcome: "success" };
}

export async function gatewayDevice(request: Request) {
    const header = request.headers.get("authorization");
    const payload = extractDeviceFromAuthHeader(header);
    if (!payload || !header) return null;
    const where = {
        id: payload.deviceId, locationId: payload.locationId, paired: true,
        deviceApiTokenHash: hashDeviceToken(header.replace(/^Bearer\s+/i, "")),
    };
    const device = await db.smsRelayDevice.findFirst({
        where,
        select: { id: true, locationId: true, platform: true, capabilities: true, phoneNumber: true,
            location: { select: { authRealm: true, smsRelayEnabled: true } } },
    });
    if (!device || !allowedRelayDevice(device.location.authRealm, device) || !acceptsRelayHost(request, device.platform, device.location.authRealm)) return null;
    return {
        ...device, where: {
            ...where, platform: device.platform, capabilities: { equals: device.capabilities }, phoneNumber: device.phoneNumber,
        },
    };
}

type GatewayDevice = NonNullable<Awaited<ReturnType<typeof gatewayDevice>>>;

// Apply the same restrictions at selection and at the final conditional write.
// SmsRelayOutbox has no createdAt. The original CRM message owns the deadline.
function dispatchWhere(device: GatewayDevice, carrier: boolean): Prisma.SmsRelayOutboxWhereInput | null {
    if (carrier !== isCarrierDevice(device)) return null;
    const scope = { locationId: device.locationId, deviceId: device.id, device: device.where };
    if (!carrier) return {
        ...scope,
        message: { OR: [{ source: null }, { source: { not: CARRIER_SOURCE } }] },
    };
    const grant = carrierPilot(device);
    if (!grant) return null;
    const now = new Date();
    return {
        ...scope, location: { smsRelayEnabled: true, authRealm: "estio" },
        toNumber: grant.peer, attemptCount: 0, processedAt: null, scheduledAt: { lte: now },
        message: {
            source: CARRIER_SOURCE, direction: "outbound", type: "TYPE_SMS", status: "pending",
            userId: { not: null }, createdAt: { gt: new Date(+now - CARRIER_MAX_AGE_MS), lte: now },
            clientMessageId: { not: "" },
            NOT: [
                { clientMessageId: { startsWith: "scheduled_" } }, { clientMessageId: { startsWith: "smsfallback_" } },
            ],
        },
    };
}

function unchangedClaim(job: RelayClaim, carrier: boolean) {
    return {
        id: job.id, status: job.status, lockedBy: job.lockedBy, lockedAt: job.lockedAt,
        toNumber: job.toNumber, body: job.body, messageId: job.messageId, conversationId: job.conversationId,
        conversation: { locationId: job.locationId, contactId: job.conversation.contactId, deletedAt: null, archivedAt: null },
        message: {
            conversationId: job.conversationId, status: "pending", direction: "outbound",
            userId: job.message.userId, source: job.message.source, clientMessageId: job.message.clientMessageId,
            ...(carrier ? { body: job.body, createdAt: job.message.createdAt } : {}),
        },
    };
}

export async function pollRelayJobs(device: GatewayDevice, carrier: boolean, limit: number) {
    const filter = dispatchWhere(device, carrier);
    if (!filter) return [];
    const heartbeat = await db.smsRelayDevice.updateMany({
        where: { ...device.where, ...(carrier ? { location: { smsRelayEnabled: true, authRealm: "estio" } } : {}) },
        data: { lastSeenAt: new Date(), status: "online" },
    });
    if (!heartbeat.count) return [];
    const jobs = await db.smsRelayOutbox.findMany({
        where: { ...filter, status: "processing" },
        include: smsOutreachRelations, take: carrier ? 1 : limit, orderBy: { scheduledAt: "asc" },
    });
    const results = [];
    for (const job of jobs) {
        if (await checkSmsRelayClaim(job)) continue;
        const current = dispatchWhere(device, carrier);
        if (!current) break;
        const attempt = carrier ? randomUUID() : null;
        const claim = await db.smsRelayOutbox.updateMany({
            where: { AND: [current, unchangedClaim(job, carrier), { status: "processing" }] },
            data: { status: "dispatch_accepted", lockedAt: new Date(), lockedBy: attempt },
        });
        if (claim.count) results.push({
            job_id: job.id, to: job.toNumber, body: job.body, conversation_id: job.conversationId, message_id: job.messageId,
            ...(attempt ? { attempt_id: attempt, expires_at_ms: +job.message.createdAt + CARRIER_MAX_AGE_MS } : {}),
        });
    }
    return results;
}

export async function checkInteractiveApproval(device: GatewayDevice, jobId: string) {
    if (device.platform !== "ios" || !device.capabilities.includes("interactive_sms") || isCarrierDevice(device)) return false;
    const job = await db.smsRelayOutbox.findFirst({
        where: {
            id: jobId, deviceId: device.id, device: device.where, locationId: device.locationId,
            location: { smsRelayEnabled: true, authRealm: device.location.authRealm }, status: "dispatch_accepted",
            message: { status: "pending", source: { not: CARRIER_SOURCE } },
        },
        include: smsOutreachRelations,
    });
    return Boolean(job && !await relayHold(job));
}

export async function confirmCarrierSubmission(device: GatewayDevice, jobId: string, attempt: string) {
    const filter = dispatchWhere(device, true);
    if (!filter) return false;
    const job = await db.smsRelayOutbox.findFirst({
        where: { ...filter, id: jobId, status: "dispatch_accepted", lockedBy: attempt },
        include: smsOutreachRelations,
    });
    if (!job || await relayHold(job)) return false;
    const current = dispatchWhere(device, true);
    if (!current) return false;
    // 0 -> 1 consumes the only submission. A lost HTTP response cannot reopen it.
    const claim = await db.smsRelayOutbox.updateMany({
        where: { AND: [current, unchangedClaim(job, true)] },
        data: { attemptCount: 1, lockedAt: new Date() },
    });
    return claim.count === 1;
}

export type RelayResult = "sent" | "failed" | "cancelled" | "unknown";

export async function markSmsRelayOutboxResult(args: {
    outboxId: string;
    deviceId: string;
    // The gateway always supplies its verified device. The internal legacy
    // helper can settle a paired non-carrier job without HTTP credentials.
    device?: GatewayDevice;
    attemptId?: string;
    result: RelayResult;
    errorMessage?: string | null;
}) {
    return db.$transaction(async tx => {
        // Serialize competing results and stale recovery. The loser reads the
        // committed status and must not broadcast its own version of events.
        const locked = await tx.$queryRaw<{ locationId: string }[]>`
            SELECT "locationId" FROM "SmsRelayOutbox"
            WHERE id = ${args.outboxId} AND "deviceId" = ${args.deviceId} FOR UPDATE`;
        const locationId = locked[0]?.locationId;
        if (!locationId || (args.device && args.device.locationId !== locationId)) return null;
        const scope = {
            id: args.outboxId, deviceId: args.deviceId, locationId, conversation: { locationId },
            device: args.device?.where ?? { id: args.deviceId, paired: true, locationId },
        };
        const row = await tx.smsRelayOutbox.findFirst({
            where: scope,
            include: { device: { select: { capabilities: true } }, message: { select: { source: true, conversationId: true } } },
        });
        if (!row || row.message.conversationId !== row.conversationId) return null;
        const carrier = row.message.source === CARRIER_SOURCE;
        if (isCarrierDevice(row.device) !== carrier) return null;
        if (carrier) {
            if (!args.device || !args.attemptId || args.attemptId !== row.lockedBy ||
                carrierPilot(args.device)?.peer !== row.toNumber || args.device.location.authRealm !== "estio" ||
                !args.device.location.smsRelayEnabled) return null;
        } else if (args.attemptId !== undefined || args.result === "unknown") return null;

        if (row.processedAt || ["sent", "cancelled", "dead"].includes(row.status)) return { status: row.status };
        if (row.status !== "dispatch_accepted" && row.status !== "delivery_unconfirmed") return null;
        if (carrier && args.result === "sent" && row.attemptCount !== 1) return null;
        const status = args.result === "failed" ? "dead"
            : args.result === "unknown" ? "delivery_unconfirmed" : args.result;
        const messageStatus = status === "dead" || status === "cancelled" ? "failed" : status;
        const lastError = status === "sent" ? null : status === "delivery_unconfirmed" ? UNCONFIRMED
            : args.errorMessage || (status === "cancelled" ? "Cancelled by device." : "Send failed on device.");

        const updated = await tx.smsRelayOutbox.updateMany({
            where: { ...scope, status: row.status, lockedBy: row.lockedBy, message: { source: row.message.source } },
            data: {
                // A fast reply can precede this ACK. For a confirmed carrier send,
                // use the server time when the one-shot submission was authorized.
                status, lastError, processedAt: carrier && status === "sent" && row.lockedAt ? row.lockedAt : new Date(),
                lockedAt: null, lockedBy: carrier ? row.lockedBy : null,
                attemptCount: carrier ? row.attemptCount : row.attemptCount + 1,
            },
        });
        if (!updated.count) return null;
        const { conversationId, messageId } = row;
        await tx.message.update({
            where: {
                id: messageId, conversationId, conversation: { locationId }, direction: "outbound", source: row.message.source,
                status: { in: ["pending", "delivery_unconfirmed"] },
            },
            data: { status: messageStatus },
        });
        return { status, event: { conversationId, messageId, messageStatus } };
    });
}
