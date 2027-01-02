import "server-only";
import db from "@/lib/db";
import { availableChannel, unavailableChannel } from "@/lib/conversations/channel-capabilities";
import { enqueueWhatsAppOutbound } from "@/lib/whatsapp/outbound-enqueue";
import { manualReplyContext } from "./iphone-approval";

async function linkedContext(conversationId: string) {
    const context = await manualReplyContext(conversationId, false);
    if (!context) return null;
    const phone = context.contact.phone?.trim();
    if (!phone || !/^\+?[0-9 ().-]+$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ""))) return null;
    const session = await db.whatsAppWebBridgeSession.findFirst({
        where: { locationId: context.locationId, status: "ready", isDefaultOutbound: true,
            location: { authRealm: "substo", whatsappProviderMode: "web_bridge" } },
        select: { id: true },
    });
    return session && { ...context, linkedReply: { sessionId: session.id, phone } };
}

export async function linkedCapability(conversationId: string) {
    return await linkedContext(conversationId)
        ? { ...availableChannel("Send with the linked WhatsApp account"), linkedWhatsApp: true }
        : unavailableChannel("whatsapp_not_connected");
}

export async function queueLinkedReply(input: {
    conversationId: string; contactId: string; clientMessageId: string; messageBody: string;
}) {
    const context = await linkedContext(input?.conversationId);
    const body = typeof input?.messageBody === "string" ? input.messageBody.trim() : "";
    if (!context || context.contact.id !== input.contactId || !body || body.length > 4096 ||
        typeof input.clientMessageId !== "string" || !/^cmid_[a-zA-Z0-9_-]{1,100}$/.test(input.clientMessageId)) {
        return { success: false as const, error: "Check the WhatsApp connection, contact and message." };
    }
    const result = await enqueueWhatsAppOutbound({
        locationId: context.locationId, actorUserId: context.actorUserId, contactId: context.contact.id,
        conversationGhlId: input.conversationId, conversationInternalId: input.conversationId,
        kind: "text", transport: "web_bridge", source: "app_user", body,
        linkedReply: context.linkedReply, clientMessageId: input.clientMessageId,
    });
    return { ...result, success: true as const, body };
}
