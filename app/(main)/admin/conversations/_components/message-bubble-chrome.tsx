"use client";

import { format } from "date-fns";
import { memo } from "react";
import {
    AlertTriangle,
    ArrowRight,
    Check,
    CheckCheck,
    ChevronDown,
    ChevronUp,
    Clock,
    Mail,
    Send,
    Smartphone,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { IPHONE_SMS_SOURCE } from "./conversation-iphone-sms";
import { deriveOutboundWhatsAppUiState, type OutboundWhatsAppUiTone } from "./conversation-message-actions";
import type { MessageBubbleTheme } from "./message-bubble-theme";

type MessageBubbleChromeMessage = {
    id: string;
    type: string;
    direction: "inbound" | "outbound";
    status?: string;
    sendState?: string;
    outboxState?: {
        transport?: string | null;
        stoSecureDelivery?: boolean | null;
        status?: string | null;
        scheduledAt?: string | null;
        attemptCount?: number | null;
        lastError?: string | null;
    } | null;
    dateAdded: string | Date;
    subject?: string;
    emailFrom?: string;
    emailTo?: string;
    contactName?: string;
    source?: string;
};

interface MessageBubbleChromeProps {
    message: MessageBubbleChromeMessage;
    isEmail: boolean;
    isSMS: boolean;
    isWhatsApp: boolean;
    isOutbound: boolean;
    isExpanded: boolean;
    theme: MessageBubbleTheme;
    contactName?: string;
    contactPhone?: string;
    onExpandToggle: () => void;
    onResendMessage?: (messageId: string) => void | Promise<void>;
    failureFallbackLabel?: string | null;
    smsFallbackLabel?: string | null;
    smsFallbackUnavailableLabel?: string | null;
    onSendSmsFallback?: (messageId: string) => void | Promise<void>;
}

export const MessageBubbleChannelHeader = memo(function MessageBubbleChannelHeader({
    message,
    isEmail,
    isSMS,
    isWhatsApp,
    isOutbound,
    isExpanded,
    theme,
    contactName,
    contactPhone,
}: Omit<MessageBubbleChromeProps, "onExpandToggle" | "onResendMessage">) {
    const shouldShowMessagingHeader = (isSMS || isWhatsApp) && message.status === "failed";

    return (
        <>
            {/* SMS/WhatsApp Header */}
            {shouldShowMessagingHeader && (
                <div className={cn(
                    "mb-1.5 rounded-md px-2 py-1 text-xs flex items-center gap-1.5 border min-w-0",
                    theme.channelHeaderClassName
                )}>
                    <Smartphone className={cn("h-3 w-3 shrink-0", theme.channelHeaderIconClassName)} />
                    <span className="shrink-0 font-medium">{isWhatsApp ? "WhatsApp" : "SMS"}</span>
                    <span className="flex-1 w-0 min-w-0 truncate">
                        {isOutbound
                            ? `To: ${contactPhone || contactName || "Contact"}`
                            : `From: ${contactPhone || contactName || "Contact"}`
                        }
                    </span>
                </div>
            )}

            {/* Email Specific Header */}
            {isEmail && (
                <div className="flex flex-col border-b border-form-line">
                    {/* Top: Type Label and Expand Hint */}
                    <div className={cn("px-4 py-2 text-xs font-semibold flex items-center justify-between gap-2", isOutbound ? "bg-[color:color-mix(in_srgb,var(--form-accent)_50%,var(--form-surface))] text-white border-b border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)]" : "bg-form-soft text-form-body")}>
                        <div className="flex items-center gap-2">
                            <Mail className="h-3 w-3 shrink-0" />
                            <span className="opacity-70 text-xs">Email Message</span>
                        </div>
                        {!isExpanded && <span className={cn("font-normal text-xs shrink-0", isOutbound ? "text-form-accent" : "text-form-muted")}>Click to expand</span>}
                    </div>

                    {/* Middle: Subject */}
                    <div className="px-4 py-2 bg-form-surface">
                        <span className="font-semibold text-sm text-form-ink block break-words">{message.subject || "No Subject"}</span>
                    </div>

                    {/* Bottom: From -> To */}
                    {(message.contactName || message.emailFrom || message.emailTo) && (
                        <div className="px-4 pb-2 flex flex-wrap items-center gap-2 text-xs text-form-muted bg-form-surface">
                            <span className="flex items-center gap-1 max-w-[45%] truncate" title={message.emailFrom}>
                                <span className="font-medium text-form-body">From:</span> {message.emailFrom || (isOutbound ? "You" : message.contactName || "Contact")}
                            </span>
                            <ArrowRight className="h-3 w-3 text-form-canvas shrink-0" />
                            <span className="flex items-center gap-1 max-w-[45%] truncate" title={message.emailTo}>
                                <span className="font-medium text-form-body">To:</span> {message.emailTo || (isOutbound ? message.contactName || "Contact" : "You")}
                            </span>
                        </div>
                    )}
                </div>
            )}
        </>
    );
});

export const MessageBubbleEmailExpandFooter = memo(function MessageBubbleEmailExpandFooter({
    isEmail,
    isExpanded,
    onExpandToggle,
}: Pick<MessageBubbleChromeProps, "isEmail" | "isExpanded" | "onExpandToggle">) {
    if (!isEmail) return null;

    return (
        <div
            className="bg-form-soft border-t p-1 flex justify-center cursor-pointer hover:bg-form-soft transition-colors"
            onClick={onExpandToggle}
        >
            {isExpanded ? (
                <div className="flex items-center gap-1 text-xs font-medium text-form-muted">
                    <span className="opacity-0 group-hover:opacity-100 transition-opacity">Collapse</span>
                    <ChevronUp className="h-4 w-4" />
                </div>
            ) : (
                <div className="flex items-center gap-1 text-xs font-medium text-form-muted">
                    <span className="opacity-0 hover:opacity-100 transition-opacity">Expand</span>
                    <ChevronDown className="h-4 w-4" />
                </div>
            )}
        </div>
    );
});

export const MessageBubbleTimestampStatusRow = memo(function MessageBubbleTimestampStatusRow({
    message,
    isEmail,
    isSMS,
    isWhatsApp,
    isOutbound,
    theme,
    contactName,
    onResendMessage,
    failureFallbackLabel,
    smsFallbackLabel,
    smsFallbackUnavailableLabel,
    onSendSmsFallback,
}: Omit<MessageBubbleChromeProps, "isExpanded" | "contactPhone" | "onExpandToggle">) {
    const whatsAppUiState = isWhatsApp && isOutbound
        ? deriveOutboundWhatsAppUiState(message, {
            smsRelayEnabled: !!smsFallbackLabel,
            contactPhone: null,
        })
        : null;
    const toneClassName: Record<OutboundWhatsAppUiTone, string> = {
        muted: "text-form-muted bg-form-soft border-form-line",
        info: "text-form-accent bg-form-soft border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)]",
        success: "text-form-accent bg-form-soft border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)]",
        warning: "text-form-notice bg-form-notice-bg border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)]",
        danger: "text-form-danger bg-form-removed-bg border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)]",
    };
    const isIphone = message.source === IPHONE_SMS_SOURCE;
    const unknownSms = isSMS && (message.status === "delivery_unconfirmed" || message.outboxState?.status === "delivery_unconfirmed");
    const smsLabel = isIphone ? "iPhone SMS" : message.source?.toLowerCase().includes("android") ? "Android SMS" : "SMS";
    const compactChannelLabel = isWhatsApp ? "WA" : isSMS ? smsLabel : isEmail ? "Email" : "Message";

    return (
        <div className="flex items-center gap-1 mt-0.5 px-1 justify-between select-none min-w-0 leading-none">
            <span className={cn("text-xs flex gap-1 items-center flex-1 min-w-0 truncate", theme.timestampTextClassName)}>
                {isEmail && <Mail className="h-3 w-3 shrink-0" />}
                {(isSMS || isWhatsApp) && <Smartphone className="h-3 w-3 shrink-0" />}
                <span className="truncate" title={`${compactChannelLabel} • ${format(new Date(message.dateAdded), "PP p")}`}>
                    {compactChannelLabel} • {(message.contactName || contactName) && !isOutbound ? "Contact" : "You"} • {format(new Date(message.dateAdded), "MMM d, h:mm a")}
                </span>
            </span>

            {isOutbound && (isSMS || isWhatsApp) && (
                <span className={cn("flex items-center gap-1 ml-2", unknownSms ? "min-w-0 max-w-full" : "shrink-0")}>
                    {whatsAppUiState && (
                        <span
                            className={cn(
                                "flex items-center gap-1 px-1.5 py-0.5 rounded text-xs border font-medium max-w-[190px]",
                                toneClassName[whatsAppUiState.tone]
                            )}
                            title={whatsAppUiState.detail || whatsAppUiState.lastError || whatsAppUiState.label}
                        >
                            {whatsAppUiState.icon === "alert" && <AlertTriangle className="h-3 w-3 shrink-0" />}
                            {whatsAppUiState.icon === "clock" && <Clock className={cn("h-3 w-3 shrink-0", whatsAppUiState.showSpinner && "animate-spin")} />}
                            {whatsAppUiState.icon === "send" && <Send className="h-3 w-3 shrink-0" />}
                            {whatsAppUiState.icon === "check" && <Check className="h-3 w-3 shrink-0" />}
                            {whatsAppUiState.icon === "checkCheck" && <CheckCheck className={cn("h-3 w-3 shrink-0", whatsAppUiState.label === "Read" ? "text-form-accent" : "")} />}
                            <span className="truncate">{whatsAppUiState.detail || whatsAppUiState.label}</span>
                        </span>
                    )}
                    {unknownSms && (
                        <span role="status" className={cn("flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium", toneClassName.warning)}>
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            Delivery unknown{isIphone ? " · Check iPhone" : ""}
                        </span>
                    )}
                    {!unknownSms && !whatsAppUiState && (message.status === "sending" || message.status === "pending") && (
                        <Clock className="h-3 w-3 text-form-muted" aria-label="Sending" />
                    )}
                    {!unknownSms && !whatsAppUiState && message.status === "sent" && (
                        <Check className="h-3 w-3 text-form-muted" aria-label="Sent" />
                    )}
                    {!unknownSms && !whatsAppUiState && (message.status === "delivered" || message.status === "read" || message.status === "played") && (
                        <CheckCheck className={cn("h-3 w-3", message.status === "read" || message.status === "played" ? "text-form-accent" : "text-form-muted")} aria-label={message.status === "read" ? "Read" : "Delivered"} />
                    )}
                    {(!unknownSms && !whatsAppUiState && message.status === "failed") && (
                        <div className="flex items-center gap-1">
                            <span className="flex items-center gap-1 text-form-danger bg-form-removed-bg px-1.5 py-0.5 rounded text-xs border border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] font-medium">
                                <AlertTriangle className="h-3 w-3" />
                                Failed
                            </span>
                            {!isIphone && onResendMessage && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onResendMessage(message.id);
                                    }}
                                    className="text-xs text-form-accent hover:text-form-accent hover:underline px-1 py-0.5 rounded transition-colors"
                                >
                                    Resend
                                </button>
                            )}
                            {failureFallbackLabel && (
                                <span className="text-xs text-form-danger px-1 py-0.5 max-w-[220px] truncate" title={failureFallbackLabel}>
                                    {failureFallbackLabel}
                                </span>
                            )}
                            {smsFallbackLabel && onSendSmsFallback && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onSendSmsFallback(message.id);
                                    }}
                                    className="text-xs text-form-added-text bg-form-added-bg hover:bg-form-added-bg border border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] px-1.5 py-0.5 rounded transition-colors"
                                >
                                    {smsFallbackLabel}
                                </button>
                            )}
                            {smsFallbackUnavailableLabel && (
                                <span className="text-xs text-form-muted bg-form-soft border border-form-line px-1.5 py-0.5 rounded">
                                    {smsFallbackUnavailableLabel}
                                </span>
                            )}
                        </div>
                    )}
                    {whatsAppUiState?.canResend && onResendMessage && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onResendMessage(message.id);
                            }}
                            className="text-xs text-form-accent hover:text-form-accent hover:underline px-1 py-0.5 rounded transition-colors"
                        >
                            {whatsAppUiState.label === "Send not confirmed" ? "Retry message" : "Resend"}
                        </button>
                    )}
                    {whatsAppUiState && failureFallbackLabel && (
                        <span className="text-xs text-form-danger px-1 py-0.5 max-w-[220px] truncate" title={failureFallbackLabel}>
                            {failureFallbackLabel}
                        </span>
                    )}
                    {whatsAppUiState?.canSmsFallback && smsFallbackLabel && onSendSmsFallback && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onSendSmsFallback(message.id);
                            }}
                            className="text-xs text-form-added-text bg-form-added-bg hover:bg-form-added-bg border border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] px-1.5 py-0.5 rounded transition-colors"
                        >
                            {smsFallbackLabel}
                        </button>
                    )}
                    {whatsAppUiState && smsFallbackUnavailableLabel && (
                        <span className="text-xs text-form-muted bg-form-soft border border-form-line px-1.5 py-0.5 rounded">
                            {smsFallbackUnavailableLabel}
                        </span>
                    )}
                </span>
            )}
        </div>
    );
});
