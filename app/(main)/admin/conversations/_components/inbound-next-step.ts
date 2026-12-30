import type { Conversation, Message } from "@/lib/ghl/conversations";

type Thread = Pick<Conversation, "id" | "contactId" | "providerContactId" | "legacyContactId" | "status">;
type Source = Pick<Message, "id" | "conversationId" | "contactId" | "direction" | "body" | "type" | "dateAdded">;

export function inboundSource(thread: Thread, messages: readonly Source[]) {
    if (!thread.id || !thread.contactId || thread.status === "closed") return null;
    // Do not infer the next action from a stale or ambiguously ordered snapshot.
    let latest: Source | undefined;
    let time = -Infinity;
    let tied = false;
    for (const message of messages) {
        const date = Date.parse(message.dateAdded);
        if (!Number.isFinite(date)) return null;
        if (date === time) tied = true;
        if (date > time) {
            latest = message;
            time = date;
            tied = false;
        }
    }
    if (!latest?.id || tied || latest.direction !== "inbound" || latest.conversationId !== thread.id) return null;
    // Local contacts without a provider ID have an empty ID in message-loading.ts.
    if (latest.contactId && ![thread.contactId, thread.providerContactId, thread.legacyContactId].includes(latest.contactId)) return null;
    if (!/^(TYPE_)?(SMS(_RELAY)?|WHATSAPP|EMAIL|WEBCHAT|LIVE_CHAT)$/i.test(latest.type)) return null;
    return latest.body?.trim() ? latest : null;
}

export function taskProposal(body: string) {
    const text = body.trim();
    return { title: "Follow up: " + text.replace(/\s+/g, " ").slice(0, 180), description: text };
}
