import { Mail, MessageCircle, MessageSquare } from "lucide-react";
import type { Conversation } from "@/lib/ghl/conversations";
import {
    deriveConversationDisplayChannel,
    getConversationDisplayChannelLabel,
    type ConversationDisplayChannel,
} from "@/lib/conversations/channel-summary";

/**
 * Map GHL conversation type codes to friendly display names
 */
export function getChannelInfo(type: string): { name: string; icon: React.ReactNode; color: string } {
    const typeUpper = type?.toUpperCase() || '';

    if (typeUpper.includes('EMAIL')) {
        return { name: 'Email', icon: <Mail className="w-3 h-3" />, color: 'bg-form-soft text-form-accent' };
    }
    if (typeUpper.includes('NOTE')) {
        return { name: 'Note', icon: <MessageSquare className="w-3 h-3" />, color: 'bg-form-soft text-form-body' };
    }
    if (typeUpper.includes('WHATSAPP')) {
        return { name: 'WhatsApp', icon: <MessageCircle className="w-3 h-3" />, color: 'bg-form-added-bg text-form-added-text' };
    }
    if (typeUpper.includes('PHONE') || typeUpper.includes('SMS') || typeUpper.includes('CALL')) {
        return { name: 'SMS', icon: <MessageSquare className="w-3 h-3" />, color: 'bg-form-soft text-form-accent' };
    }
    if (typeUpper.includes('WEBCHAT') || typeUpper.includes('LIVE')) {
        return { name: 'Live Chat', icon: <MessageSquare className="w-3 h-3" />, color: 'bg-form-notice-bg text-form-notice' };
    }
    // Fallback
    return { name: type || 'Unknown', icon: <MessageSquare className="w-3 h-3" />, color: 'bg-form-soft text-form-body' };
}

export function getConversationChannelInfo(
    conversation: Pick<Conversation, "lastMessageType" | "type" | "lastMessageSource" | "lastMessageChannel">
): { name: string; icon: React.ReactNode; color: string; channel: ConversationDisplayChannel } {
    const channel = deriveConversationDisplayChannel(conversation);
    if (channel === "SMS_RELAY") {
        return {
            name: getConversationDisplayChannelLabel(channel),
            icon: <MessageSquare className="w-3 h-3" />,
            color: "bg-form-soft text-form-accent",
            channel,
        };
    }

    const fallbackInfo = getChannelInfo(channel === "Unknown" ? conversation.lastMessageType || conversation.type : channel);
    return {
        ...fallbackInfo,
        name: channel === "Unknown" ? fallbackInfo.name : getConversationDisplayChannelLabel(channel),
        channel,
    };
}
