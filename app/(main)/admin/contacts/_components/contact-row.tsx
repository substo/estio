"use client";

import { useCrmRealm } from "../../_components/crm-realm";
import { crmContactTypeLabel, crmGoalLabel } from "@/lib/branding/crm-vocabulary";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FormButton } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { AlertTriangle, Link as LinkIcon, Link2, MessageCircle, MessageCirclePlus, RefreshCw } from "lucide-react";
import { GoogleSyncManager } from "./google-sync-manager";
import { EditContactDialog } from "./edit-contact-dialog";
import { ContactData } from "./contact-form";
import { openOrStartConversationForContact } from "../actions";
import { LeadSourceBadge } from "./lead-source-badge";
import { LeadScoreBadge } from "./lead-score-badge";
import { canStartContactConversation } from "@/lib/contacts/conversation-start";
import { CONTACT_TYPE_CONFIG, DEFAULT_CONTACT_TYPE, isKnownContactType } from "./contact-types";

interface ContactRowProps {
    contact: ContactData & {
        createdAt: Date;
        updatedAt: Date;
        propertyRoles: any[];
        companyRoles: any[];
        heatScore: number;
        status: string;
        googleContactId?: string | null;
        lastGoogleSync?: Date | null;
        error?: string | null;
        conversations?: Array<{
            id: string;
            ghlConversationId?: string | null;
            unreadCount: number;
            deletedAt?: Date | null;
            archivedAt?: Date | null;
            lastMessageAt?: Date | null;
        }>;
    };
    leadSources: string[];
    // For navigation in Google Sync Manager
    // For navigation in Google Sync Manager
    allContacts?: ContactData[];
    currentIndex?: number;
    isGoogleConnected?: boolean;
    isGhlConnected?: boolean;
    canManage?: boolean;
    timeZone?: string | null;
}

export function ContactRow({ contact, leadSources, allContacts, currentIndex, isGoogleConnected = false, isGhlConnected = false, canManage = true, timeZone = null }: ContactRowProps) {
    const router = useRouter();
    const [managerOpen, setManagerOpen] = useState(false);
    const [isOpeningConversation, startConversationTransition] = useTransition();
    const [conversationError, setConversationError] = useState<string | null>(null);

    const isLinked = !!contact.googleContactId;
    const hasError = !!contact.error;
    const conversation = contact.conversations?.[0];
    const hasConversation = !!conversation?.id;
    const canStartConversation = canStartContactConversation(contact);
    const contactType = isKnownContactType(contact.contactType) ? contact.contactType : DEFAULT_CONTACT_TYPE;
    const realm = useCrmRealm();
    const contactTypeLabel = crmContactTypeLabel(realm, contactType);
    const getConversationHref = (conversationId: string) => {
        const params = new URLSearchParams({
            id: conversationId,
        });

        if (conversation?.deletedAt) {
            params.set("view", "trash");
        } else if (conversation?.archivedAt) {
            params.set("view", "archived");
        }

        return `/admin/conversations?${params.toString()}`;
    };
    // Add 2 second buffer to ignore micro-differences (race condition fixes)
    const isOutOfSync = isLinked && !hasError && contact.lastGoogleSync &&
        (new Date(contact.updatedAt).getTime() > new Date(contact.lastGoogleSync).getTime() + 2000);

    const handleConversationClick = (e: React.MouseEvent) => {
        e.stopPropagation();
        setConversationError(null);

        if (hasConversation && conversation?.id) {
            router.push(getConversationHref(conversation.id));
            return;
        }

        if (!canStartConversation || isOpeningConversation) return;

        startConversationTransition(async () => {
            const res = await openOrStartConversationForContact(contact.id);
            if (res?.success && res.conversationId) {
                router.push(`/admin/conversations?id=${encodeURIComponent(res.conversationId)}`);
                router.refresh();
                return;
            }
            setConversationError(res?.error || "Failed to open conversation");
        });
    };

    return (
        <>
            <tr>
                <td className="w-[144px]">
                <div className="flex flex-col gap-1">
                    <StudioTime value={contact.createdAt} timeZone={timeZone} style="date" />
                    {contact.leadSource && (
                        <LeadSourceBadge source={contact.leadSource} />
                    )}
                </div>
            </td>
                <td className="w-[180px]">
                    <Link
                        href={`/admin/contacts/${contact.id}/view`}
                        className="fm-link-strong block max-w-[180px] truncate"
                        title={contact.name || "Unnamed contact"}
                    >
                        {contact.name || "Unnamed contact"}
                    </Link>
                </td>
                <td className="w-[220px]">
                    <div className="flex max-w-[220px] flex-col">
                        <span className="truncate" title={contact.email || undefined}>{contact.email || "No email"}</span>
                        <span className="fm-meta truncate" title={contact.phone || undefined}>{contact.phone || "No phone"}</span>
                    </div>
                </td>
                <td className="w-[112px]">
                    <span className="fm-tag whitespace-nowrap">{contactTypeLabel}</span>
                </td>
                <td className="w-[320px]">
                    <div className="flex max-w-[320px] flex-col gap-1">
                        {(contact.propertyRoles.length === 0 && contact.companyRoles.length === 0) ? (
                            <span className="fm-meta truncate">No linked property or company</span>
                        ) : (
                            <>
                                {contact.propertyRoles.map((r, i) => (
                                    <span key={`prop-${i}`} className="block truncate fm-meta" title={`${r.role}: ${r.property.title}`}>
                                        <span className="font-semibold capitalize">{r.role}:</span> {r.property.title}
                                    </span>
                                ))}
                                {contact.companyRoles.map((r, i) => (
                                    <span key={`comp-${i}`} className="block truncate fm-meta" title={`${r.role}: ${r.company.name}`}>
                                        <span className="font-semibold capitalize">{r.role}:</span> {r.company.name}
                                    </span>
                                ))}
                            </>
                        )}
                    </div>
                </td>
                <td className="w-[96px]">
                    <div className="flex w-full flex-col items-center gap-0.5">
                        <LeadScoreBadge score={contact.leadScore ?? 0} />
                        {contact.qualificationStage && (
                        <span className="fm-meta text-center">
                            {contact.qualificationStage.replace(/_/g, ' ')}
                        </span>
                        )}
                    </div>
                </td>
                <td className="w-[120px]">
                    <div className="flex items-center gap-2 whitespace-nowrap">
                        <span className={hasError ? "fm-tag fm-tag--warn" : contact.status === 'success' ? "fm-tag fm-tag--ok" : "fm-tag"}>
                            {hasError ? 'Sync error' : contact.status ? contact.status.charAt(0).toUpperCase() + contact.status.slice(1) : 'Unknown'}
                        </span>

                        {/* Google Sync Status Icon */}
                        {canManage ? <FormButton
                            variant="ghost"
                            size="icon-sm"
                            className={hasError ? "text-[var(--form-danger)]" : undefined}
                            onClick={(e) => { e.stopPropagation(); setManagerOpen(true); }}
                            title={hasError ? contact.error! : isOutOfSync ? "Local changes not yet sent to Google" : isLinked ? "Linked to Google" : "Not linked to Google. Select to link."}
                            aria-label={hasError ? `Google sync error: ${contact.error}` : isOutOfSync ? "Google contact sync pending" : isLinked ? "Manage linked Google contact" : "Link contact to Google"}
                        >
                            {hasError ? (
                                <AlertTriangle className="h-4 w-4" />
                            ) : isOutOfSync ? (
                                <RefreshCw className="h-4 w-4" />
                            ) : isLinked ? (
                                <LinkIcon className="h-4 w-4" />
                            ) : (
                                <Link2 className="h-4 w-4 opacity-50" />
                            )}
                        </FormButton> : <span className="fm-tag">Read-only</span>}
                    </div>
                </td>
                <td className="fm-sticky fm-sticky-edge right-16 w-[112px]" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-2 whitespace-nowrap">
                        <TooltipProvider delayDuration={200}>
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <FormButton
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        className="relative"
                                        onClick={handleConversationClick}
                                        disabled={isOpeningConversation || (!hasConversation && !canStartConversation)}
                                        aria-label={hasConversation ? "Open conversation" : "Start conversation"}
                                    >
                                        {hasConversation ? (
                                            <>
                                                <MessageCircle className="h-4 w-4" />
                                                {!!conversation?.unreadCount && conversation.unreadCount > 0 && (
                                                    <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-1 rounded-full bg-[var(--form-accent)] text-[var(--form-on-accent)] text-xs leading-[14px] text-center">
                                                        {conversation.unreadCount > 9 ? "9+" : conversation.unreadCount}
                                                    </span>
                                                )}
                                            </>
                                        ) : (
                                            <MessageCirclePlus className={`h-4 w-4 ${canStartConversation ? "" : "opacity-40"}`} />
                                        )}
                                    </FormButton>
                                </TooltipTrigger>
                                <TooltipContent side="top">
                                    {hasConversation
                                        ? `Open conversation${conversation && conversation.unreadCount > 0 ? ` (${conversation.unreadCount} unread)` : ""}`
                                        : canStartConversation
                                            ? "Start conversation"
                                            : "No phone or email to start conversation"}
                                </TooltipContent>
                            </Tooltip>
                        </TooltipProvider>
                        {hasConversation ? (
                            <Link
                                href={getConversationHref(conversation!.id)}
                                className="fm-link-strong fm-meta"
                                onClick={(e) => e.stopPropagation()}
                            >
                                Open
                            </Link>
                        ) : (
                            <span className="fm-meta">
                                {isOpeningConversation ? "Creating…" : canStartConversation ? "Start" : "No phone or email"}
                            </span>
                        )}
                    </div>
                    {conversationError && (
                        <p className="fm-note" role="alert">{conversationError}</p>
                    )}
                </td>
                <td className="fm-sticky fm-sticky-edge right-0 w-16" onClick={(e) => e.stopPropagation()} >
                    {/* Explicit stop propagation for the action cell */}
                    {canManage ? <EditContactDialog
                        contact={contact}
                        leadSources={leadSources}
                        isGoogleConnected={isGoogleConnected}
                        isGhlConnected={isGhlConnected}
                    /> : <span className="fm-meta">Read-only</span>}
                </td>
            </tr>
            {/* Render Manager outside of tr */}
            {canManage && managerOpen && (
                <GoogleSyncManager
                    contact={allContacts ? undefined : contact}
                    contacts={allContacts as any}
                    initialIndex={currentIndex}
                    open={managerOpen}
                    onOpenChange={setManagerOpen}
                />
            )}
        </>
    );
}
