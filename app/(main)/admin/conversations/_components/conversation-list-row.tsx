import { useCrmRealm } from "../../_components/crm-realm";
import { crmContactTypeLabel } from "@/lib/branding/crm-vocabulary";
import { Checkbox } from "@/components/ui/checkbox";
import { Conversation } from "@/lib/ghl/conversations";
import { cn } from "@/lib/utils";
import { Clock3, Link as LinkIcon, Sparkles } from "lucide-react";
import { getConversationChannelInfo } from "./conversation-channel-info";

interface ConversationListRowProps {
    conversation: Conversation;
    attentionReason?: string;
    selectedId: string | null;
    isSelectionMode: boolean;
    isChecked: boolean;
    onSelect: (id: string) => void;
    onToggleSelect?: (id: string, checked: boolean) => void;
    onHoverConversation?: (id: string) => void;
    onOpenPropertyCampaign?: (campaignId: string, candidateId: string) => void;
}

const CONTACT_TYPE_TONES: Record<string, string> = {
    lead: "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent",
    contact: "border-form-line bg-form-soft text-form-body",
    agent: "border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg text-form-notice",
    owner: "border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg text-form-added-text",
    tenant: "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent",
    partner: "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent",
    associate: "border-form-line bg-form-soft text-form-body",
    maintenance: "border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg text-form-danger",
    company: "border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg text-form-added-text",
    whatsappgroup: "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent",
    "ref-groupmember": "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent",
};

function formatContactTypeLabel(contactType?: string | null) {
    const trimmed = String(contactType || "").trim();
    if (!trimmed) return "Contact";
    if (trimmed === "WhatsAppGroup") return "Group";
    if (trimmed === "Ref-GroupMember") return "Group ref";

    return trimmed
        .replace(/[_-]+/g, " ")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function getContactTypeTone(contactType?: string | null) {
    const key = String(contactType || "Contact").trim().toLowerCase().replace(/\s+/g, "");
    return CONTACT_TYPE_TONES[key] || "border-form-line bg-form-surface text-form-body";
}

function formatScheduledBadgeTime(value?: string | null) {
    if (!value) return "";
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return date.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

export function ConversationListRow({
    conversation,
    attentionReason,
    selectedId,
    isSelectionMode,
    isChecked,
    onSelect,
    onToggleSelect,
    onHoverConversation,
    onOpenPropertyCampaign,
}: ConversationListRowProps) {
    const realm = useCrmRealm();
    const channel = getConversationChannelInfo(conversation);
    const initials = conversation.contactName?.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
    const timestamp = conversation.lastMessageDate;
    const date = new Date(timestamp < 1e12 ? timestamp * 1000 : timestamp);
    const recent = date.toDateString() === new Date().toDateString();
    const contactType = conversation.contactType?.trim();
    const contactTypeLabel = realm === "substo" && contactType !== "Ref-GroupMember"
        ? crmContactTypeLabel(realm, contactType || "Contact")
        : formatContactTypeLabel(contactType);
    const contactTypeTone = getContactTypeTone(realm === "substo" ? contactTypeLabel : contactType);
    const recommendation = realm === "estio" && onOpenPropertyCampaign ? conversation.propertyRecommendation : null;
    const scheduledSummary = conversation.scheduledMessages;
    const scheduledCount = Number(scheduledSummary?.count || 0);
    const scheduledTime = formatScheduledBadgeTime(scheduledSummary?.nextScheduledFor || null);
    const isActive = selectedId === conversation.id && !isSelectionMode;
    const accessibleName = `${conversation.contactName || conversation.contactId || "Unknown contact"}, ${channel.name}${conversation.unreadCount > 0 ? `, ${conversation.unreadCount} unread` : ""}`;

    const activateRow = () => {
        if (isSelectionMode && onToggleSelect) {
            onToggleSelect(conversation.id, !isChecked);
        } else {
            onSelect(conversation.id);
        }
    };

    return (
        <div
            data-conversation-id={conversation.id}
            role="option"
            tabIndex={0}
            aria-selected={isSelectionMode ? isChecked : isActive}
            aria-label={attentionReason ? accessibleName + ", " + attentionReason : accessibleName}
            className={cn(
                "border-b motion-safe:transition-colors flex items-start py-3 pl-2 pr-3 cursor-pointer w-full min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)]",
                isActive ? "bg-form-soft border-l-form-accent" : "border-l-transparent",
                isSelectionMode && isChecked ? "bg-form-soft" : "hover:bg-form-soft",
                selectedId === conversation.id ? "border-l-4" : "border-l-4"
            )}
            // In Selection Mode, clicking the row toggles selection (UX choice)
            // OR clicking the row still selects it for view, but clicking Checkbox selects for action.
            // Usually Select Mode implies clicking row selects for action.
            onClick={activateRow}
            onKeyDown={(event) => {
                if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                event.preventDefault();
                activateRow();
            }}
            onMouseEnter={() => onHoverConversation?.(conversation.id)}
        >
            {/* Checkbox for Selection Mode */}
            {isSelectionMode && onToggleSelect && (
                <div
                    className="mr-3 pt-1"
                    onClick={(e) => e.stopPropagation()}
                >
                    <Checkbox
                        aria-label={`Select conversation with ${conversation.contactName || conversation.contactId || "Unknown contact"}`}
                        checked={isChecked}
                        onCheckedChange={(checked: boolean | string) => onToggleSelect(conversation.id, checked === true)}
                    />
                </div>
            )}

            {!isSelectionMode && <span aria-hidden className="mr-2.5 grid size-9 shrink-0 place-items-center rounded-full bg-form-soft text-xs font-semibold text-form-body ring-1 ring-inset ring-form-line">
                {initials || "?"}
            </span>}
            <div className="flex-1 min-w-0 w-0 overflow-hidden">
                {/* Contact name */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                    <h4 className="block w-full min-w-0 flex-1 truncate font-semibold text-sm">
                        {conversation.contactName || conversation.contactId || "Unknown Contact"}
                    </h4>
                    <div className="ml-2 mr-0.5 flex-none shrink-0 flex items-center gap-1">
                        {timestamp > 0 && Number.isFinite(date.getTime()) && <time suppressHydrationWarning dateTime={date.toISOString()}
                            className="text-[11px] font-normal text-form-muted">
                            {recent ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                        </time>}
                        {conversation.unreadCount > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-form-danger text-white text-xs leading-[18px] text-center font-semibold">
                                {conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}
                            </span>
                        )}
                        {(conversation as any).activeDealId && (
                            <div title={`Linked to Deal: ${(conversation as any).activeDealTitle}`}>
                                <LinkIcon className="h-3 w-3 text-form-accent" />
                            </div>
                        )}
                    </div>
                </div>
                {conversation.lastMessageBody && !/note|activity|call/i.test(conversation.lastMessageType || conversation.type)
                    && conversation.lastMessageSource !== "ai_property_evidence" && (
                    <p className="mt-0.5 truncate text-[13px] text-form-muted">
                        {conversation.lastMessageDirection === "outbound" ? "You: " : ""}{conversation.lastMessageBody}
                    </p>
                )}
                {attentionReason && <p className="mt-0.5 text-xs font-medium text-form-accent">{attentionReason}</p>}
                <div className="mt-1 flex min-w-0 items-center gap-1.5">
                    <div className="flex min-w-0 items-center gap-1 text-form-muted">
                        {channel.icon}
                        <span className="truncate text-xs">{channel.name}</span>
                    </div>
                    <span
                        aria-label={`Contact type: ${contactTypeLabel}`}
                        title={`Contact type: ${contactTypeLabel}`}
                        className={cn(
                            "inline-flex h-4 max-w-[104px] shrink-0 items-center rounded border px-1.5 text-xs font-semibold leading-none",
                            contactTypeTone
                        )}
                    >
                        <span className="truncate">{contactTypeLabel}</span>
                    </span>
                    {scheduledCount > 0 && (
                        <span
                            title={scheduledSummary?.nextBody || "Scheduled message"}
                            className={cn(
                                "inline-flex h-4 max-w-[164px] shrink-0 items-center gap-1 rounded border px-1.5 text-xs font-semibold leading-none",
                                scheduledSummary?.reviewRecommended
                                    ? "border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg text-form-notice"
                                    : "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent"
                            )}
                        >
                            <Clock3 className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">
                                {scheduledCount} scheduled{scheduledTime ? ` · ${scheduledTime}` : ""}
                            </span>
                        </span>
                    )}
                    {recommendation && onOpenPropertyCampaign && (
                        <button
                            type="button"
                            aria-label={`Open recommended property ${recommendation.label}`}
                            title={`Recommended property: ${recommendation.label}`}
                            className="inline-flex h-4 max-w-[184px] shrink-0 items-center gap-1 rounded border border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg px-1.5 text-xs font-semibold leading-none text-form-added-text hover:bg-form-added-bg"
                            onClick={(event) => {
                                event.stopPropagation();
                                onOpenPropertyCampaign(recommendation.campaignId, recommendation.candidateId);
                            }}
                        >
                            <Sparkles className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">
                                {recommendation.count > 1
                                    ? `${recommendation.count} recommended`
                                    : `Send ${recommendation.label}`}
                            </span>
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
