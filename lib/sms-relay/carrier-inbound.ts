import { z } from "zod";
import db from "@/lib/db";
import { publishConversationRealtimeEvent } from "@/lib/realtime/conversation-events";
import { carrierPilot } from "./carrier-pilot";

const REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const source = "sms_relay_iphone";
const e164 = z.string().regex(/^\+[1-9]\d{6,14}$/);
const replySchema = z.object({
    event_id: z.string().regex(/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i),
    from: e164,
    to: e164,
    received_at_ms: z.number().int().positive().safe(),
    body: z.string().max(4096).refine(text => !!text.trim() && !text.includes("\0")),
});

// A second filter for the dedicated test peer. Never rely on text alone to establish consent.
function looksLikeCode(body: string) {
    const text = body.normalize("NFKC");
    return /\b(?:otp|pin|passcode|password|verification|code|2fa|mfa|one[ -]?time)\b|κωδικ|do not share|don't share/iu.test(text)
        || /(?:^|[^\p{Nd}])\p{Nd}(?:[ -]?\p{Nd}){3,}/u.test(text);
}

type Device = Parameters<typeof carrierPilot>[0] & { location: { smsRelayEnabled: boolean; authRealm: string } };
type Result =
    | { status: "created"; messageId: string; conversationId: string }
    | { status: "duplicate"; messageId: string }
    | { status: "error"; httpStatus: 403 | 422; reason: string };

const forbidden = { status: "error", httpStatus: 403, reason: "Carrier sync unavailable" } as const;
const rejected = { status: "error", httpStatus: 422, reason: "Ineligible SMS reply" } as const;
class IneligibleThread extends Error {}

export async function processCarrierInbound(
    device: Device,
    tokenHash: string,
    input: unknown,
): Promise<Result> {
    const pilot = carrierPilot(device);
    if (!pilot || device.location.authRealm !== "estio" || !device.location.smsRelayEnabled) return forbidden;
    const parsed = replySchema.safeParse(input);
    if (!parsed.success) return rejected;
    const { from, to, body, event_id, received_at_ms } = parsed.data;
    if (from !== pilot.peer || to !== pilot.line || from === to || looksLikeCode(body)) return rejected;

    const { id: deviceId, locationId } = device;
    const clientMessageId = `smsrelay:iphone:${locationId}:${deviceId}:${event_id.toLowerCase()}`;
    const receivedAt = new Date(received_at_ms);
    const now = Date.now();
    const result = await db.$transaction(async (tx): Promise<Result> => {
        const findDuplicate = () => tx.message.findFirst({
            where: { clientMessageId, source, direction: "inbound", conversation: { locationId } },
            select: { id: true },
        });
        // A lost response can be retried after the original send ages out of the window.
        const existing = await findDuplicate();
        if (existing) return { status: "duplicate", messageId: existing.id };
        if (received_at_ms < now - REPLY_WINDOW_MS || received_at_ms > now + CLOCK_SKEW_MS) return rejected;

        // A shared or reassigned number must not select an arbitrary conversation.
        const jobs = await tx.smsRelayOutbox.findMany({
            where: {
                locationId, deviceId, toNumber: from, status: "sent",
                processedAt: { gte: new Date(now - REPLY_WINDOW_MS), lte: receivedAt },
                message: { source, type: "TYPE_SMS", direction: "outbound", status: "sent" },
            },
            distinct: ["conversationId"],
            orderBy: { processedAt: "desc" },
            take: 2,
            select: {
                conversationId: true, conversation: { select: { contactId: true } },
                message: { select: { conversationId: true } },
            },
        });
        if (jobs.length !== 1 || jobs[0].message.conversationId !== jobs[0].conversationId) return rejected;
        const { conversationId, conversation: { contactId } } = jobs[0];

        // The global unique clientMessageId also serializes simultaneous retries.
        const [message] = await tx.message.createManyAndReturn({
            skipDuplicates: true,
            data: [{
                conversationId, clientMessageId, type: "TYPE_SMS", direction: "inbound",
                source, status: "delivered", body, createdAt: receivedAt,
            }],
            select: { id: true },
        });
        if (!message) {
            const duplicate = await findDuplicate();
            return duplicate ? { status: "duplicate", messageId: duplicate.id } : rejected;
        }

        // Recheck the pairing, grant inputs and current contact on the write. A miss
        // rolls back the insert. The row stays locked through the preview update.
        const updated = await tx.conversation.updateMany({
            where: {
                id: conversationId, locationId, contactId, deletedAt: null, archivedAt: null,
                contact: { locationId, phone: from },
                location: {
                    smsRelayEnabled: true, authRealm: "estio",
                    smsRelayDevices: { some: {
                        id: deviceId, paired: true, deviceApiTokenHash: tokenHash, platform: "ios",
                        phoneNumber: to, capabilities: { equals: device.capabilities },
                    } },
                },
            },
            data: { unreadCount: { increment: 1 }, status: "open" },
        });
        if (updated.count !== 1) throw new IneligibleThread();
        await tx.conversation.updateMany({
            where: { id: conversationId, locationId, lastMessageAt: { lt: receivedAt } },
            data: { lastMessageAt: receivedAt, lastMessageBody: body, lastMessageType: "TYPE_SMS" },
        });
        return { status: "created", messageId: message.id, conversationId };
    }).catch(error => {
        if (error instanceof IneligibleThread) return rejected;
        throw error;
    });

    if (result.status === "created") {
        // Refresh from persisted history without copying SMS content into Redis
        // or optimistically appending a delayed message at the end of the chat.
        void publishConversationRealtimeEvent({
            type: "message.inbound", locationId, conversationId: result.conversationId,
        }).catch(() => {});
    }
    return result;
}
