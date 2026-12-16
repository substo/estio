
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import db from "@/lib/db";
import { hasGoogleTokens } from "@/lib/google/credentials";
import { EditContactForm } from "../../_components/edit-contact-dialog";
import ContactView from "../../_components/contact-view";
import { buildContactVisibilityWhere, canManageContact, getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { QuickAssistStartButton } from "@/app/(main)/admin/viewings/sessions/_components/quick-assist-start-button";
import { VIEWING_SESSION_QUICK_START_SOURCES } from "@/lib/viewings/sessions/types";
import { Crumbs, EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import Link from "next/link";

function ContactMessage({ title, children }: { title: string; children: string }) {
    return <FormPage width="narrow"><EmptyState title={title} action={<Link href="/admin/contacts" className={formButtonClass({ variant: "surface" })}>Back to contacts</Link>}>{children}</EmptyState></FormPage>;
}

export const dynamic = "force-dynamic";

export default async function ContactViewPage({ params, searchParams }: { params: Promise<{ id: string }>, searchParams: Promise<{ locationId?: string }> }) {
    const { id } = await params;
    const { locationId: searchLocationId } = await searchParams;

    if (id === "new") {
        return <ContactMessage title="This contact does not exist yet">Create the contact first, then open it from the list.</ContactMessage>;
    }

    const access = await getActiveContactsAccess(searchLocationId);
    if (!access) return <ContactMessage title="You cannot open this contact">Sign in again, or ask a Location admin for access.</ContactMessage>;
    const locationId = access.locationId;

    const contact = await db.contact.findFirst({
        where: { id, ...buildContactVisibilityWhere(access, 'location') },
        include: {
            propertyRoles: {
                include: {
                    property: true
                }
            },
            companyRoles: {
                include: {
                    company: true
                }
            },
            conversations: {
                select: {
                    id: true,
                    ghlConversationId: true,
                    unreadCount: true,
                    deletedAt: true,
                    archivedAt: true,
                    lastMessageAt: true,
                },
                orderBy: [
                    { lastMessageAt: "desc" },
                    { createdAt: "desc" },
                ],
                take: 1,
            },
        },
    });

    if (!contact) {
        return <ContactMessage title="Contact not found">It may have been deleted or assigned to another team member.</ContactMessage>;
    }

    const languageProfiles = await (db as any).contactLanguage.findMany({
        where: { contactId: contact.id },
        select: { language: true, confidence: true, source: true },
        orderBy: [{ lastSeenAt: 'desc' }, { language: 'asc' }],
    }).catch(() => []);

    // Viewings are fetched by EditContactForm now

    // Fetch Lead Sources
    const leadSourcesData = await db.leadSource.findMany({
        where: { locationId },
        select: { name: true },
        orderBy: { name: 'asc' }
    });
    const leadSources = leadSourcesData.map(ls => ls.name);

    // Check Outlook connection status
    const { getOutlookStatusAction } = await import("../../outlook-actions");
    const outlookStatus = await getOutlookStatusAction();
    const isOutlookConnected = outlookStatus.connected;



    // Check Google connection (User-level)
    const { auth } = await import("@clerk/nextjs/server");
    const { userId } = await auth();
    let isGoogleConnected = false;
    if (userId) {
        const dbUser = await db.user.findUnique({
            where: { clerkId: userId },
            select: { id: true, googleSyncEnabled: true }
        });
        isGoogleConnected = !!(dbUser?.googleSyncEnabled && await hasGoogleTokens(dbUser.id));
    }

    // Check GHL connection (Location-level)
    // We already have 'locationId' used to fetch contact.
    // Fetch location details if needed to check token.
    const locationObj = await db.location.findUnique({
        where: { id: locationId },
        select: { ghlAccessToken: true, timeZone: true }
    });
    const isGhlConnected = !!locationObj?.ghlAccessToken;
    const canManage = canManageContact(access, contact.assignedUserId);

    return (
        <FormPage width="page">
            <Crumbs items={[{ label: "Contacts", href: "/admin/contacts" }, { label: contact.name || contact.email || contact.phone || "Contact" }]} />
            {canManage && await getRequestAuthRealm() === "estio" ? <div className="flex justify-end">
                <QuickAssistStartButton
                    label="Start Live Assist session"
                    locationId={locationId}
                    contactId={contact.id}
                    quickStartSource={VIEWING_SESSION_QUICK_START_SOURCES.contact}
                />
            </div> : null}
            {canManage ? <EditContactForm
                contact={{ ...contact, languageProfiles }}
                leadSources={leadSources}
                initialMode="view"
                isOutlookConnected={isOutlookConnected}
                isGoogleConnected={isGoogleConnected}
                isGhlConnected={isGhlConnected}
            /> : <ContactView
                contact={{ ...contact, languageProfiles }}
                leadSources={leadSources}
                canManage={false}
                isOutlookConnected={isOutlookConnected}
                isGoogleConnected={isGoogleConnected}
                isGhlConnected={isGhlConnected}
                timeZone={locationObj?.timeZone ?? null}
            />}
        </FormPage>
    );
}
