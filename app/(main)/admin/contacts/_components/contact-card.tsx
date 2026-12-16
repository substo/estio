"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle, MessageCirclePlus } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { crmContactTypeLabel } from "@/lib/branding/crm-vocabulary";
import { canStartContactConversation } from "@/lib/contacts/conversation-start";
import { useCrmRealm } from "../../_components/crm-realm";
import { openOrStartConversationForContact } from "../actions";
import { ContactData } from "./contact-form";
import { EditContactDialog } from "./edit-contact-dialog";
import { LeadScoreBadge } from "./lead-score-badge";
import { DEFAULT_CONTACT_TYPE, isKnownContactType } from "./contact-types";

type ContactCardProps = {
    contact: ContactData & {
        createdAt: Date;
        propertyRoles: any[];
        companyRoles: any[];
        status: string;
        error?: string | null;
        conversations?: Array<{ id: string; unreadCount: number; deletedAt?: Date | null; archivedAt?: Date | null }>;
    };
    leadSources: string[];
    isGoogleConnected?: boolean;
    isGhlConnected?: boolean;
    canManage?: boolean;
    timeZone?: string | null;
};

/** One contact as a card, for phones. The table row shows the same facts on wide screens. */
export function ContactCard({ contact, leadSources, isGoogleConnected = false, isGhlConnected = false, canManage = true, timeZone = null }: ContactCardProps) {
    const router = useRouter();
    const realm = useCrmRealm();
    const [opening, startOpening] = useTransition();
    const [error, setError] = useState<string | null>(null);
    const conversation = contact.conversations?.[0];
    const canStart = canStartContactConversation(contact);
    const type = isKnownContactType(contact.contactType) ? contact.contactType : DEFAULT_CONTACT_TYPE;
    const links = [
        ...contact.propertyRoles.map((r) => `${r.role}: ${r.property.title}`),
        ...contact.companyRoles.map((r) => `${r.role}: ${r.company.name}`),
    ];

    const openConversation = () => {
        setError(null);
        if (conversation?.id) {
            const params = new URLSearchParams({ id: conversation.id });
            if (conversation.deletedAt) params.set("view", "trash");
            else if (conversation.archivedAt) params.set("view", "archived");
            router.push(`/admin/conversations?${params.toString()}`);
            return;
        }
        if (!canStart || opening) return;
        startOpening(async () => {
            const res = await openOrStartConversationForContact(contact.id);
            if (res?.success && res.conversationId) {
                router.push(`/admin/conversations?id=${encodeURIComponent(res.conversationId)}`);
                router.refresh();
                return;
            }
            setError(res?.error || "Could not open the conversation. Try again.");
        });
    };

    return (
        <li className="fm-panel" style={{ gap: "0.6rem" }}>
            <div className="fm-split" style={{ flexWrap: "nowrap", alignItems: "start" }}>
                <div className="grid min-w-0 gap-0.5">
                    <Link href={`/admin/contacts/${contact.id}/view`} className="fm-link-strong truncate">{contact.name || "Unnamed contact"}</Link>
                    <span className="fm-meta truncate">{contact.email || "No email"} · {contact.phone || "No phone"}</span>
                </div>
                <LeadScoreBadge score={contact.leadScore ?? 0} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                <span className="fm-tag">{crmContactTypeLabel(realm, type)}</span>
                <span className={contact.error ? "fm-tag fm-tag--warn" : contact.status === "success" ? "fm-tag fm-tag--ok" : "fm-tag"}>
                    {contact.error ? "Sync error" : contact.status ? contact.status.charAt(0).toUpperCase() + contact.status.slice(1) : "Unknown"}
                </span>
                <span className="fm-meta">Added <StudioTime value={contact.createdAt} timeZone={timeZone} style="date" /></span>
            </div>
            {links.length > 0 && <p className="fm-meta" style={{ overflowWrap: "anywhere" }}>{links.slice(0, 3).join(" · ")}{links.length > 3 ? ` · +${links.length - 3} more` : ""}</p>}
            <div className="flex flex-wrap items-center gap-2">
                <FormButton variant="surface" size="sm" onClick={openConversation} loading={opening} disabled={!conversation?.id && !canStart}
                    icon={conversation?.id ? <MessageCircle aria-hidden="true" /> : <MessageCirclePlus aria-hidden="true" />}>
                    {conversation?.id ? `Conversation${conversation.unreadCount > 0 ? ` (${conversation.unreadCount} unread)` : ""}` : canStart ? "Start conversation" : "No phone or email"}
                </FormButton>
                {canManage ? <EditContactDialog contact={contact} leadSources={leadSources} isGoogleConnected={isGoogleConnected} isGhlConnected={isGhlConnected} /> : <span className="fm-tag">Read-only</span>}
            </div>
            {error && <p className="fm-note" role="alert">{error}</p>}
        </li>
    );
}
