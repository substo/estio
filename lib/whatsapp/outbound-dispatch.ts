import { OutreachHoldError, requireOutreachDelivery } from "@/lib/conversations/outreach-guard";
import db from "@/lib/db";
import {
    WHATSAPP_CLOUD_PROVIDER,
    extractCloudWamId,
    getDefaultWhatsAppCloudChannel,
    sendWhatsAppCloudMedia,
    sendWhatsAppCloudTemplate,
    sendWhatsAppCloudText,
} from "@/lib/whatsapp/client";
import { createWhatsAppMediaReadUrl } from "@/lib/whatsapp/media-r2";
import {
    getWhatsAppWebBridgeConversationChatId,
    isResolvedWhatsAppWebBridgeChatAvailable,
    isResolvedWhatsAppWebBridgeChatUsableForSend,
    resolveWhatsAppWebBridgeChatForPhone,
    sendWhatsAppWebBridgeMessage,
    WHATSAPP_WEB_BRIDGE_PROVIDER,
} from "@/lib/whatsapp/web-bridge";
import { sendTwilioMessage } from "@/lib/twilio/client";
import {
    createDeviceEgressOfflineError,
    getWhatsAppDeviceEgressStatus,
} from "@/lib/device-tunnel/status";
import {
    hasValidatedWebBridgePhoneIdentity,
    recordValidatedWebBridgePhoneIdentity,
} from "@/lib/whatsapp/web-bridge-identity";

export type WhatsAppOutboundDispatchResult = {
    transport: string;
    provider: string;
    providerAccountId: string;
    wamId: string | null;
};

function normalizePhoneDigits(phone: string | null | undefined): string {
    return String(phone || "").replace(/\D/g, "");
}

function toMediaType(kind: string): "image" | "audio" | "video" | "document" {
    if (kind === "audio") return "audio";
    if (kind === "video") return "video";
    if (kind === "document") return "document";
    return "image";
}

function extractTwilioMessageId(response: any): string | null {
    return response?.sid ? String(response.sid) : null;
}

async function resolveWebBridgeRecipient(row: any, normalizedPhone: string) {
    const hasValidatedPhone = row.contactId && normalizedPhone
        ? await hasValidatedWebBridgePhoneIdentity({
            locationId: row.locationId,
            contactId: row.contactId,
            phone: normalizedPhone,
        })
        : false;
    const webBridgeConversationChatId = hasValidatedPhone && row.conversationId
        ? await getWhatsAppWebBridgeConversationChatId({
            locationId: row.locationId,
            conversationId: row.conversationId,
        })
        : "";
    if (webBridgeConversationChatId) return webBridgeConversationChatId;

    if (normalizedPhone && normalizedPhone.length >= 7) {
        const resolved = await resolveWhatsAppWebBridgeChatForPhone({
            locationId: row.locationId,
            phone: normalizedPhone,
        });
        if (!isResolvedWhatsAppWebBridgeChatAvailable(resolved)
            && !isResolvedWhatsAppWebBridgeChatUsableForSend(resolved)) {
            throw new Error("This number is not available on WhatsApp.");
        }
        if (row.contactId && isResolvedWhatsAppWebBridgeChatAvailable(resolved)) {
            await recordValidatedWebBridgePhoneIdentity({
                locationId: row.locationId,
                contactId: row.contactId,
                phone: normalizedPhone,
                source: "outbound_resolution",
            });
        }
        return String(resolved.chatId || "").trim();
    }

    return "";
}

async function createSignedMediaUrl(payload: any) {
    const objectKey = String(payload?.objectKey || "").trim();
    const contentType = String(payload?.contentType || "").trim();
    const fileName = String(payload?.fileName || "upload");
    if (!objectKey || !contentType) {
        throw new Error("Missing media payload details.");
    }

    const signedMediaUrl = await createWhatsAppMediaReadUrl({
        key: objectKey,
        contentType,
        fileName,
        expiresInSeconds: 300,
    });

    return { signedMediaUrl, contentType, fileName };
}

export async function dispatchWhatsAppOutbound(row: any, options?: {
    beforeProviderDispatch?: (context: { transport: string; providerAccountId: string }) => Promise<void>;
}): Promise<WhatsAppOutboundDispatchResult> {
    const payload = (row.payload || {}) as any;
    const transport = String(row.transport || "web_bridge").trim() || "web_bridge";
    if (transport === "evolution") {
        throw new Error("Evolution API has been retired. Recreate or resend this message through WhatsApp Web Bridge or Cloud API.");
    }

    const normalizedPhone = normalizePhoneDigits(row.contact?.phone);
    if (transport !== "web_bridge" && (!normalizedPhone || normalizedPhone.length < 7)) {
        throw new Error("Contact phone is missing or invalid for WhatsApp send.");
    }

    const verifyClaim = async () => {
        await requireOutreachDelivery({
            locationId: row.locationId, conversationId: row.conversationId, contactId: row.contactId,
            channel: "whatsapp", expectedPhone: row.contact?.phone ?? null,
            ...(transport === "web_bridge" && payload.linkedReply && {
                substoLinkedSessionId: payload.linkedReply.sessionId, expectedPhone: payload.linkedReply.phone,
            }),
            actorUserId: row.message?.source === "viewing_reminder" ? undefined : payload.actorUserId ?? null,
            automated: row.message?.source !== "app_user" || row.kind !== "text",
            body: payload.text || row.message?.body,
        });
        if (!row.id || !row.lockedBy || !row.lockedAt || !row.messageId || !await db.whatsAppOutboundOutbox.findFirst({
            where: {
                id: row.id, locationId: row.locationId, conversationId: row.conversationId, contactId: row.contactId,
                status: "processing", lockedBy: row.lockedBy, lockedAt: row.lockedAt, messageId: row.messageId,
                message: { conversationId: row.conversationId, direction: "outbound", status: { in: ["pending", "queued", "sending", "processing", "blocked_egress", "failed"] } },
            },
            select: { id: true },
        })) throw new OutreachHoldError("WhatsApp claim or recipient changed. Check delivery before retrying.");
    };
    await verifyClaim();

    let wamId: string | null = null;
    let provider = "whatsapp_retired";
    let providerAccountId = "default";

    if (transport === "cloud_api") {
        provider = WHATSAPP_CLOUD_PROVIDER;
        const channel = await getDefaultWhatsAppCloudChannel(row.locationId);
        const channelId = channel?.id || null;
        providerAccountId = String(channel?.phoneNumberId || row.location?.whatsappPhoneNumberId || "default");
        await options?.beforeProviderDispatch?.({ transport, providerAccountId });

        if (row.kind === "text") {
            const text = String(payload?.text || row.message?.body || "");
            if (!text.trim()) {
                throw new Error("Cannot send empty WhatsApp message body.");
            }
            await verifyClaim();
            const response = await sendWhatsAppCloudText(row.locationId, normalizedPhone, text, channelId, {
                beforeSend: verifyClaim,
                previewUrl: typeof payload?.linkPreviewRequested === "boolean" ? payload.linkPreviewRequested : null,
            });
            wamId = extractCloudWamId(response);
        } else if (row.kind === "template") {
            const templateName = String(payload?.templateName || "").trim();
            const templateLanguage = String(payload?.templateLanguage || "").trim();
            if (!templateName || !templateLanguage) {
                throw new Error("WhatsApp template payload is missing name or language.");
            }
            await verifyClaim();
            const response = await sendWhatsAppCloudTemplate(row.locationId, normalizedPhone, {
                name: templateName,
                language: templateLanguage,
                category: payload?.templateCategory || null,
                components: Array.isArray(payload?.templateComponents) ? payload.templateComponents : [],
            }, channelId, verifyClaim);
            wamId = extractCloudWamId(response);
        } else {
            const { signedMediaUrl, contentType, fileName } = await createSignedMediaUrl(payload);
            const caption = String(payload?.caption || "").trim() || undefined;
            await verifyClaim();
            const response = await sendWhatsAppCloudMedia(row.locationId, normalizedPhone, {
                mediaType: toMediaType(String(row.kind || "")),
                mediaUrl: signedMediaUrl,
                caption,
                mimetype: contentType,
                fileName,
            }, channelId, verifyClaim);
            wamId = extractCloudWamId(response);
        }
    } else if (transport === "web_bridge") {
        const egressStatus = await getWhatsAppDeviceEgressStatus(row.locationId);
        if (egressStatus.required && !egressStatus.available) {
            throw createDeviceEgressOfflineError(egressStatus.reason);
        }

        provider = WHATSAPP_WEB_BRIDGE_PROVIDER;
        providerAccountId = row.locationId;

        if (payload.linkedReply && normalizePhoneDigits(payload.linkedReply.phone) !== normalizedPhone)
            throw new OutreachHoldError("The WhatsApp recipient changed.");
        const webBridgeRecipient = await resolveWebBridgeRecipient(row, normalizedPhone);
        if (!webBridgeRecipient) {
            throw new Error("Contact phone is missing and no WhatsApp Web chat id is available for this conversation.");
        }
        if (row.kind === "template") {
            throw new Error("WhatsApp templates require Cloud API transport.");
        }

        await options?.beforeProviderDispatch?.({ transport, providerAccountId });

        if (row.kind === "text") {
            const text = String(payload?.text || row.message?.body || "");
            if (!text.trim()) {
                throw new Error("Cannot send empty WhatsApp message body.");
            }
            await verifyClaim();
            const response = await sendWhatsAppWebBridgeMessage({
                locationId: row.locationId,
                to: webBridgeRecipient,
                proofMessageId: row.messageId,
                beforeSend: verifyClaim,
                text,
                linkPreview: typeof payload?.linkPreviewRequested === "boolean" ? payload.linkPreviewRequested : null,
            });
            wamId = response?.messageId ? String(response.messageId) : null;
        } else {
            const { signedMediaUrl, contentType, fileName } = await createSignedMediaUrl(payload);
            const caption = String(payload?.caption || "").trim() || undefined;
            await verifyClaim();
            const response = await sendWhatsAppWebBridgeMessage({
                locationId: row.locationId,
                to: webBridgeRecipient,
                proofMessageId: row.messageId,
                beforeSend: verifyClaim,
                mediaUrl: signedMediaUrl,
                mimetype: contentType,
                fileName,
                caption,
            });
            wamId = response?.messageId ? String(response.messageId) : null;
        }
    } else if (transport === "twilio") {
        provider = "twilio";
        providerAccountId = String(row.location?.twilioAccountSid || "default");
        await options?.beforeProviderDispatch?.({ transport, providerAccountId });
        const text = String(payload?.text || row.message?.body || "");
        if (!text.trim()) {
            throw new Error("Cannot send empty WhatsApp message body.");
        }
        await verifyClaim();
        const response = await sendTwilioMessage(row.locationId, `+${normalizedPhone}`, { body: text }, verifyClaim);
        wamId = extractTwilioMessageId(response);
    } else {
        throw new Error(`Unsupported WhatsApp transport: ${transport}`);
    }

    if (!wamId && transport !== "web_bridge") {
        throw new Error(`${transport} send did not return provider message id confirmation.`);
    }

    return { transport, provider, providerAccountId, wamId };
}
