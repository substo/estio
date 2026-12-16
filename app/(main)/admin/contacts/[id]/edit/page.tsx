
import db from "@/lib/db";
import { EditContactForm } from "../../_components/edit-contact-dialog";
import { buildContactManageWhere, getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { Crumbs, EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import Link from "next/link";

function ContactMessage({ title, children }: { title: string; children: string }) {
    return <FormPage width="narrow"><EmptyState title={title} action={<Link href="/admin/contacts" className={formButtonClass({ variant: "surface" })}>Back to contacts</Link>}>{children}</EmptyState></FormPage>;
}

export const dynamic = "force-dynamic";

export default async function ContactEditPage({ params, searchParams }: { params: Promise<{ id: string }>, searchParams: Promise<{ locationId?: string }> }) {
    const { id } = await params;
    const { locationId: searchLocationId } = await searchParams;

    if (id === "new") {
        return <ContactMessage title="This contact does not exist yet">Create the contact first, then edit it from the list.</ContactMessage>;
    }

    const access = await getActiveContactsAccess(searchLocationId);
    if (!access) return <ContactMessage title="You cannot edit this contact">Sign in again, or ask a Location admin for access.</ContactMessage>;
    const locationId = access.locationId;

    const contact = await db.contact.findFirst({
        where: { id, ...buildContactManageWhere(access) },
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
            }
        },
    });

    if (!contact) {
        return <ContactMessage title="Contact not found">It may have been deleted, or you may not be allowed to edit it.</ContactMessage>;
    }

    const languageProfiles = await (db as any).contactLanguage.findMany({
        where: { contactId: contact.id },
        select: { language: true, confidence: true, source: true },
        orderBy: [{ lastSeenAt: 'desc' }, { language: 'asc' }],
    }).catch(() => []);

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

    return (
        <FormPage width="page">
            <Crumbs items={[{ label: "Contacts", href: "/admin/contacts" }, { label: contact.name || "Contact", href: `/admin/contacts/${contact.id}/view` }, { label: "Edit" }]} />
            <EditContactForm
                contact={{ ...contact, languageProfiles, leadOtherDetails: contact.notes ?? undefined }}
                leadSources={leadSources}
                initialMode="edit"
                isOutlookConnected={isOutlookConnected}
            />
        </FormPage>
    );
}
