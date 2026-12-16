"use client";

import { FormButton, FormButtonLink } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { Pencil, Mail } from "lucide-react";
import Link from "next/link";
import { crmVocabulary, crmGoalLabel, crmStageLabel } from "@/lib/branding/crm-vocabulary";
import { useCrmRealm } from "../../_components/crm-realm";
import { useRouter } from "next/navigation";
import { DialogFooter } from "@/components/ui/dialog";
import { useState } from "react";
import { EditContactDialog } from "./edit-contact-dialog";
import { ContactData } from "./contact-form";
import { CONTACT_TYPE_CONFIG, contactTypeConfigForApp, ContactType, DEFAULT_CONTACT_TYPE, isKnownContactType } from "./contact-types";
import { OutlookSyncManager } from "./outlook-sync-manager";


// Helper to safely display values
const DisplayField = ({ label, value, className = "" }: { label: string, value: React.ReactNode | string | number | null | undefined, className?: string }) => {
    if (value === null || value === undefined || value === "") return null;
    return (
        <div className={`fm-kv ${className}`}>
            <dt>{label}</dt>
            <dd>{value}</dd>
        </div>
    );
};

const DisplaySection = ({ title, children }: { title: string, children: React.ReactNode }) => {
    return (
        <section className="fm-panel" style={{ gap: "1rem", padding: "1.25rem" }} aria-label={title}>
            <h2 className="fm-h3">{title}</h2>
            <dl className="fm-kv-grid">
                {children}
            </dl>
        </section>
    );
};

interface ContactViewProps {
    contact: any; // Using any for flexibility to accommodate relations, but ideally should be typed
    propertyMap?: Record<string, string>; // ID -> Title/Ref
    userMap?: Record<string, string>; // ID -> Name
    leadSources?: string[];
    variant?: 'page' | 'modal';
    isOutlookConnected?: boolean;
    isGoogleConnected?: boolean;
    isGhlConnected?: boolean;
    canManage?: boolean;
    timeZone?: string | null;
}

export default function ContactView({
    contact,
    propertyMap = {},
    userMap = {},
    leadSources = [],
    variant = 'page',
    isOutlookConnected = false,
    isGoogleConnected = false,
    isGhlConnected = false,
    canManage = true,
    timeZone = null
}: ContactViewProps) {
    const router = useRouter();
    const [outlookOpen, setOutlookOpen] = useState(false);

    const resolveProperty = (id: string) => {
        return propertyMap[id] || id;
    };

    // Format arrays of IDs to lists of names
    const renderPropertyList = (ids: string[]) => {
        if (!ids || ids.length === 0) return null;
        return (
            <ul className="list-disc pl-5 grid gap-1">
                {ids.map(id => (
                    <li key={id}>
                        <Link href={`/admin/properties/${id}/view`} className="fm-link">
                            {resolveProperty(id)}
                        </Link>
                    </li>
                ))}
            </ul>
        );
    };

    // Format Roles
    const propertyRoles = contact.propertyRoles || [];
    const companyRoles = contact.companyRoles || [];
    const viewings = contact.viewings || []; // Assuming these might be passed attached

    // Determine Config
    const contactType = isKnownContactType(contact.contactType)
        ? (contact.contactType as ContactType)
        : DEFAULT_CONTACT_TYPE;
    const realm = useCrmRealm();
    const vocabulary = crmVocabulary(realm);
    const config = contactTypeConfigForApp(realm, contactType);

    const latestConversation: { id: string; unreadCount: number; lastMessageAt?: string | Date | null; deletedAt?: string | Date | null; archivedAt?: string | Date | null } | undefined = Array.isArray(contact.conversations) ? contact.conversations[0] : undefined;
    const conversationHref = latestConversation
        ? `/admin/conversations?id=${encodeURIComponent(latestConversation.id)}${latestConversation.deletedAt ? "&view=trash" : latestConversation.archivedAt ? "&view=archived" : ""}`
        : "/admin/conversations";

    return (
        <div className={variant === 'modal' ? "flex flex-col h-full overflow-hidden" : "grid gap-6 pb-12"}>
            {/* Header / Actions - Only show in Page variant */}
            {variant === 'page' && (
                <div className="fm-page-head">
                    <FormButtonLink variant="ghost" href="/admin/contacts">Back to contacts</FormButtonLink>
                    <div className="flex flex-wrap gap-2">
                        {contact.email && isOutlookConnected && (
                            <FormButton variant="surface" onClick={() => setOutlookOpen(true)} icon={<Mail className="h-4 w-4" aria-hidden="true" />}>
                                Outlook emails
                            </FormButton>
                        )}
                        {canManage ? <EditContactDialog
                            contact={contact}
                            leadSources={leadSources}
                            isGoogleConnected={isGoogleConnected}
                            isGhlConnected={isGhlConnected}
                            trigger={
                                <FormButton variant="primary" icon={<Pencil className="h-4 w-4" aria-hidden="true" />}>
                                    Edit contact
                                </FormButton>
                            }
                        /> : <span className="fm-tag">Read-only</span>}
                    </div>
                </div>
            )}

            {/* Content Container - Scrollable in Modal, Normal in Page */}
            <div className={variant === 'modal' ? "flex-1 overflow-y-auto px-1" : ""}>
                <div className="grid gap-4 max-w-5xl mx-auto">

                    {/* 1. KEY DETAILS */}
                    <DisplaySection title="Key details">
                        <DisplayField label="Name" value={contact.name} />
                        <DisplayField label="Email" value={contact.email} />
                        <DisplayField label="Phone" value={contact.phone} />
                        {contact.contactType && <DisplayField label="Type" value={config.label} />}
                        <DisplayField label="Status" value={contact.status} />
                        {config.showLeadFields && <DisplayField label="Heat score" value={contact.heatScore} />}
                        <DisplayField label="Created" value={contact.createdAt ? <StudioTime value={contact.createdAt} timeZone={timeZone} style="date" /> : null} />
                        <DisplayField label="Last updated" value={contact.updatedAt ? <StudioTime value={contact.updatedAt} timeZone={timeZone} style="date" /> : null} />
                    </DisplaySection>

                    {/* Conversation link: the page fetches the latest conversation with the contact. */}
                    {latestConversation && (
                        <section className="fm-panel" style={{ gap: "0.5rem", padding: "1.25rem" }} aria-label="Conversations">
                            <div className="fm-split">
                                <h2 className="fm-h3">Conversations</h2>
                                <FormButtonLink variant="surface" size="sm" href={conversationHref}>Open in inbox</FormButtonLink>
                            </div>
                            <p className="fm-meta">
                                {latestConversation.unreadCount > 0 ? `${latestConversation.unreadCount} unread. ` : ""}
                                Last message {latestConversation.lastMessageAt ? <StudioTime value={latestConversation.lastMessageAt} timeZone={timeZone} /> : "not recorded"}
                                {latestConversation.deletedAt ? ". In Trash." : latestConversation.archivedAt ? ". Archived." : "."}
                            </p>
                        </section>
                    )}

                    {/* 2. LEAD DETAILS */}
                    {config.showLeadFields && (
                        <DisplaySection title="Lead details">
                            <DisplayField label="Goal" value={crmGoalLabel(realm, contact.leadGoal)} />
                            <DisplayField label="Priority" value={contact.leadPriority} />
                            <DisplayField label="Stage" value={crmStageLabel(realm, contact.leadStage || "Unassigned")} />
                            <DisplayField label="Source" value={contact.leadSource} />
                            <DisplayField label={vocabulary.assignedPerson} value={contact.assignedUserId ? (userMap[contact.assignedUserId] || contact.assignedUserId) : null} />
                            <DisplayField label="Next action" value={contact.leadNextAction} />
                            <DisplayField label="Follow-up date" value={contact.leadFollowUpDate ? <StudioTime value={contact.leadFollowUpDate} timeZone={timeZone} style="date" /> : null} />
                        </DisplaySection>
                    )}

                    {/* 3. REQUIREMENTS */}
                    {config.visibleTabs.includes('requirements') && (
                        <DisplaySection title="Requirements">
                            <DisplayField label="Status" value={contact.requirementStatus} />
                            <DisplayField label="Condition" value={contact.requirementCondition} />
                            <DisplayField label="District" value={contact.requirementDistrict} />
                            <DisplayField label="Bedrooms" value={contact.requirementBedrooms} />
                            <DisplayField label="Price range" value={contact.requirementMinPrice || contact.requirementMaxPrice ? `${contact.requirementMinPrice ?? "Any"} to ${contact.requirementMaxPrice ?? "Any"}` : null} />

                            {/* Arrays */}
                            {contact.requirementPropertyTypes && contact.requirementPropertyTypes.length > 0 && (
                                <div className="fm-kv" style={{ gridColumn: "1 / -1" }}>
                                    <dt>Property types</dt>
                                    <dd className="flex flex-wrap gap-2">
                                        {contact.requirementPropertyTypes.map((t: string) => (
                                            <span key={t} className="fm-tag">{t}</span>
                                        ))}
                                    </dd>
                                </div>
                            )}
                            {contact.requirementPropertyLocations && contact.requirementPropertyLocations.length > 0 && (
                                <div className="fm-kv" style={{ gridColumn: "1 / -1" }}>
                                    <dt>Locations</dt>
                                    <dd className="flex flex-wrap gap-2">
                                        {contact.requirementPropertyLocations.map((l: string) => (
                                            <span key={l} className="fm-tag">{l}</span>
                                        ))}
                                    </dd>
                                </div>
                            )}
                            <DisplayField label="Other requirements" value={contact.requirementOtherDetails} className="[grid-column:1/-1]" />
                        </DisplaySection>
                    )}


                    {/* 4. MATCHING */}
                    {config.visibleTabs.includes('matching') && (
                        <DisplaySection title="Matching">
                            <DisplayField label="Criteria" value={contact.matchingPropertiesToMatch} />
                            <DisplayField label="Email matched properties" value={contact.matchingEmailMatchedProperties} />
                            <DisplayField label="Frequency" value={contact.matchingNotificationFrequency} />
                            <DisplayField label="Last match date" value={contact.matchingLastMatchDate ? <StudioTime value={contact.matchingLastMatchDate} timeZone={timeZone} style="date" /> : 'Never'} />
                        </DisplaySection>
                    )}

                    {/* 5. LISTS */}
                    {config.visibleTabs.includes('properties') && (contact.propertiesInterested?.length > 0 || contact.propertiesInspected?.length > 0 || contact.propertiesMatched?.length > 0) && (
                        <section className="fm-panel" style={{ gap: "1rem", padding: "1.25rem" }} aria-label="Property lists">
                            <h2 className="fm-h3">Property lists</h2>
                            <dl className="fm-kv-grid">
                                {contact.propertiesInterested?.length > 0 && (
                                    <div className="fm-kv">
                                        <dt>Interested</dt>
                                        <dd>
                                            {renderPropertyList(contact.propertiesInterested)}
                                        </dd>
                                    </div>
                                )}
                                {contact.propertiesInspected?.length > 0 && (
                                    <div className="fm-kv">
                                        <dt>Inspected</dt>
                                        <dd>
                                            {renderPropertyList(contact.propertiesInspected)}
                                        </dd>
                                    </div>
                                )}
                                {contact.propertiesMatched?.length > 0 && (
                                    <div className="fm-kv">
                                        <dt>Matched</dt>
                                        <dd>
                                            {renderPropertyList(contact.propertiesMatched)}
                                        </dd>
                                    </div>
                                )}
                            </dl>
                        </section>
                    )}

                    {/* 6. ROLES */}
                    {(propertyRoles.length > 0 || companyRoles.length > 0) && (
                        <DisplaySection title="Roles and links">
                            {propertyRoles.map((role: any) => (
                                <DisplayField
                                    key={role.id}
                                    label={`${role.role} at property`}
                                    value={
                                        role.property ? (
                                            <Link href={`/admin/properties/${role.property.id}/view`} className="fm-link">
                                                {role.property.reference || role.property.title}
                                            </Link>
                                        ) : 'Unknown property'
                                    }
                                />
                            ))}
                            {companyRoles.map((role: any) => (
                                <DisplayField
                                    key={role.id}
                                    label={`${role.role} at company`}
                                    value={role.company ? <Link href={`/admin/companies/${role.company.id}/view`} className="fm-link">{role.company.name}</Link> : 'Unknown company'}
                                />
                            ))}
                        </DisplaySection>
                    )}


                </div>
            </div>

            {/* Modal Footer with Edit Action */}
            {variant === 'modal' && canManage && (
                <div className="pt-4 mt-auto">
                    <DialogFooter>
                        <FormButton variant="primary" onClick={() => router.push(`/admin/contacts/${contact.id}/edit`)} icon={<Pencil className="h-4 w-4" aria-hidden="true" />}>
                            Edit contact
                        </FormButton>
                    </DialogFooter>
                </div>
            )}

            {/* Outlook Sync Manager Dialog */}
            {contact.email && (
                <OutlookSyncManager
                    contactEmail={contact.email}
                    contactName={contact.name || 'Contact'}
                    open={outlookOpen}
                    onOpenChange={setOutlookOpen}
                />
            )}
        </div>
    );
}
