import type { Message } from "@/lib/ghl/conversations";

export const IPHONE_SMS_SOURCE = "sms_relay_iphone";

const finalStatuses = ["sent", "delivered", "read", "failed"];

// Queue receipts, snapshots and phone results arrive independently. A later
// definitive phone result may resolve an unknown outcome, never the reverse.
export function reconcileIphoneSms(previous: Message, incoming: Message): Message {
    if (previous.source !== IPHONE_SMS_SOURCE || previous.direction !== "outbound") return incoming;
    const keepOutcome = finalStatuses.includes(previous.status)
        || (previous.status === "delivery_unconfirmed" && !finalStatuses.includes(incoming.status));
    const result = keepOutcome ? previous : incoming;
    const unknown = result.status === "delivery_unconfirmed";
    // A status-only event can resolve a previous unknown without outbox details.
    const staleOutbox = finalStatuses.includes(result.status) && result.outboxState?.status === "delivery_unconfirmed";
    return {
        ...incoming,
        source: IPHONE_SMS_SOURCE,
        clientMessageId: previous.clientMessageId || incoming.clientMessageId,
        status: result.status,
        sendState: unknown ? "unknown" : result.sendState,
        outboxState: staleOutbox ? undefined : result.outboxState,
    };
}

export function reconcileIphoneSnapshot(current: Message[], snapshot: Message[]): Message[] {
    const byId = new Map<string, Message>();
    const byClientId = new Map<string, Message>();
    for (const message of current) {
        if (message.source !== IPHONE_SMS_SOURCE || message.direction !== "outbound") continue;
        byId.set(message.id, message);
        if (message.clientMessageId) byClientId.set(message.clientMessageId, message);
    }
    if (!byId.size) return snapshot;
    return snapshot.map(message => {
        const previous = byId.get(message.id) || (message.clientMessageId && byClientId.get(message.clientMessageId));
        return previous && previous.conversationId === message.conversationId
            ? reconcileIphoneSms(previous, message)
            : message;
    });
}

export function findSavedIphoneSms(snapshot: Message[], original: Message): Message | undefined {
    if (!original.clientMessageId) return;
    return snapshot.find(message =>
        message.conversationId === original.conversationId && message.direction === "outbound"
        && message.source === IPHONE_SMS_SOURCE && message.clientMessageId === original.clientMessageId);
}

export function recoverIphoneSms(messages: Message[], original: Message, saved?: Message): Message[] {
    return messages.map(message => {
        if (message.conversationId !== original.conversationId || message.clientMessageId !== original.clientMessageId
            || message.source !== IPHONE_SMS_SOURCE) return message;
        if (saved) return reconcileIphoneSms(message, saved);
        // A realtime event may already have linked the optimistic row.
        if (message.id !== original.id) return message;
        return reconcileIphoneSms(message, {
            ...message, status: "delivery_unconfirmed", outboxState: undefined,
        });
    });
}
