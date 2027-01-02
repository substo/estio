import "server-only";
import { auth } from "@clerk/nextjs/server";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { buildConversationVisibilityWhere } from "@/lib/conversations/contact-assignment-access";
import { availableChannel, unavailableChannel } from "@/lib/conversations/channel-capabilities";
import db from "@/lib/db";
import { getConversationFeatureFlags } from "@/lib/feature-flags";
import { resolveApprovalPhone, sendSmsRelayMessage } from "@/lib/sms-relay/send";

// Recheck the caller and the assigned contact on both preview and submission.
// The contact's phone, Location and actor never come from the browser.
export async function manualReplyContext(conversationId: string, sms: boolean) {
    const { userId, actor } = await auth();
    if (!userId || actor || typeof conversationId !== "string" || !conversationId ||
        await getRequestAuthRealm() !== "substo") return null;
    const { status, location, user, role, clerkUserId } = await resolveActiveLocation();
    if (status !== "authorized" || location?.authRealm !== "substo" || !role || !user ||
        userId !== clerkUserId || userId !== user.clerkId ||
        sms && !getConversationFeatureFlags(location.id, { locationSmsRelayEnabled: location.smsRelayEnabled }).smsRelayEnabled) return null;
    const conversation = await db.conversation.findFirst({
        where: {
            ...buildConversationVisibilityWhere({
                userId, internalUserId: user.id, locationId: location.id, role,
                contactAccessScope: location.contactAccessScope,
            }, "location"),
            id: conversationId, archivedAt: null, deletedAt: null,
        },
        select: { contact: { select: { id: true, locationId: true, phone: true } } },
    });
    if (conversation?.contact?.locationId !== location.id) return null;
    return { locationId: location.id, actorUserId: user.id, contact: conversation.contact };
}

export async function approvalCapability(conversationId: string) {
    const context = await manualReplyContext(conversationId, true);
    if (!context) return unavailableChannel("sms_relay_disabled");
    const phone = await resolveApprovalPhone(context.locationId, context.contact.phone);
    if (!phone.available || !phone.deviceId) return unavailableChannel(phone.reason ?? "unknown", phone.label);
    return { ...availableChannel(phone.label), approvalDeviceId: phone.deviceId };
}

export async function queueApprovalSms(input: {
    conversationId: string; contactId: string; messageBody: string; clientMessageId: string; approvalDeviceId: string;
}) {
    const context = await manualReplyContext(input?.conversationId, true);
    if (!context || context.contact.id !== input.contactId || typeof input.messageBody !== "string" ||
        typeof input.approvalDeviceId !== "string" || !input.approvalDeviceId ||
        typeof input.clientMessageId !== "string" || !/^cmid_[a-zA-Z0-9_-]{1,100}$/.test(input.clientMessageId)) {
        return { success: false as const, error: "Review the conversation and iPhone before sending." };
    }
    return sendSmsRelayMessage({
        locationId: context.locationId, actorUserId: context.actorUserId, contactId: context.contact.id,
        conversationId: input.conversationId, messageBody: input.messageBody,
        clientMessageId: input.clientMessageId, approvalDeviceId: input.approvalDeviceId,
    });
}
