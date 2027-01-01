import { FirstContact } from "@/components/onboarding/first-contact";
import db from "@/lib/db";
import Link from "next/link";
import { EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { hasGoogleTokens } from "@/lib/google/credentials";

import { AddContactDialog } from "./_components/add-contact-dialog";
import { ContactRow } from "./_components/contact-row";
import { ContactCard } from "./_components/contact-card";
import { ContactFilters } from "./_components/contact-filters";
import { GoogleContactImportDialogTrigger } from "./_components/google-contact-import-dialog-trigger";
import { PipelineBoard } from "./_components/pipeline-board";

import {
    buildContactVisibilityWhere,
    canManageContact,
    canViewLocationContacts,
    getActiveContactsAccess,
    resolveContactScope,
} from "@/lib/contacts/active-location-access";

// --- Types for Search Params ---
interface ContactSearchParams {
    first?: string;
    locationId?: string;
    q?: string;
    view?: string;
    category?: string;
    type?: string;
    priority?: string;
    filter?: string;
    sort?: string;
    source?: string;
    agent?: string;
    goal?: string;
    stage?: string;
    district?: string;
    propertyRef?: string;
    createdPreset?: string;
    updatedPreset?: string;
    scope?: string;
}

// --- Helper: Calculate date from preset ---
function getDateFromPreset(preset: string): { gte?: Date; lte?: Date } | null {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    switch (preset) {
        case 'today':
            return { gte: today };
        case 'yesterday': {
            const yesterday = new Date(today);
            yesterday.setDate(yesterday.getDate() - 1);
            return { gte: yesterday, lte: today };
        }
        case 'last_7d': {
            const d = new Date(today);
            d.setDate(d.getDate() - 7);
            return { gte: d };
        }
        case 'last_30d': {
            const d = new Date(today);
            d.setDate(d.getDate() - 30);
            return { gte: d };
        }
        case 'this_month':
            return { gte: new Date(now.getFullYear(), now.getMonth(), 1) };
        case 'last_month': {
            const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const end = new Date(now.getFullYear(), now.getMonth(), 0);
            return { gte: start, lte: end };
        }
        case 'last_3m': {
            const d = new Date(today);
            d.setMonth(d.getMonth() - 3);
            return { gte: d };
        }
        default:
            return null;
    }
}

// --- Helper: Build Quick Filter conditions ---
function getQuickFilterCondition(filter: string): object | null {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    switch (filter) {
        case 'needs_follow_up':
            return { leadFollowUpDate: { lte: now } };
        case 'created_7d': {
            const d = new Date(today);
            d.setDate(d.getDate() - 7);
            return { createdAt: { gte: d } };
        }
        case 'created_1m': {
            const d = new Date(today);
            d.setMonth(d.getMonth() - 1);
            return { createdAt: { gte: d } };
        }
        case 'created_3m': {
            const d = new Date(today);
            d.setMonth(d.getMonth() - 3);
            return { createdAt: { gte: d } };
        }
        case 'created_6m': {
            const d = new Date(today);
            d.setMonth(d.getMonth() - 6);
            return { createdAt: { gte: d } };
        }
        case 'not_updated_1m': {
            const d = new Date(today);
            d.setMonth(d.getMonth() - 1);
            return { updatedAt: { lte: d } };
        }
        case 'not_updated_3m': {
            const d = new Date(today);
            d.setMonth(d.getMonth() - 3);
            return { updatedAt: { lte: d } };
        }
        case 'not_updated_6m': {
            const d = new Date(today);
            d.setMonth(d.getMonth() - 6);
            return { updatedAt: { lte: d } };
        }
        case 'not_assigned':
            return { assignedUserId: null };
        case 'has_manual_matches':
            return {
                matchingEmailMatchedProperties: 'No - Manual',
                NOT: { propertiesMatched: { isEmpty: true } }
            };
        default:
            return null;
    }
}

// --- Helper: Get sort order ---
function getSortOrder(sort: string): { [key: string]: 'asc' | 'desc' } {
    switch (sort) {
        case 'updated_desc':
            return { updatedAt: 'desc' };
        case 'updated_asc':
            return { updatedAt: 'asc' };
        case 'created_asc':
            return { createdAt: 'asc' };
        case 'score_desc':
            return { leadScore: 'desc' };
        case 'score_asc':
            return { leadScore: 'asc' };
        case 'created_desc':
        default:
            return { createdAt: 'desc' };
    }
}

export default async function LeadsPage(props: { searchParams: Promise<ContactSearchParams> }) {
    const searchParams = await props.searchParams;
    const access = await getActiveContactsAccess();
    if (!access) return <div>Unauthorized</div>;
    const locationId = access.locationId;
    const location = await db.location.findUnique({ where: { id: locationId } });
    if (!location) return <div>No location context found.</div>;

    if (searchParams.first === "1") {
        return <FirstContact key={locationId} locationId={locationId} assignedTo={access.internalUserId} app={await getRequestAuthRealm()} />;
    }

    // Fetch full user for integration status
    const dbUser = await db.user.findUnique({
        where: { clerkId: access.userId },
        select: { id: true, googleSyncEnabled: true }
    });
    const isGoogleConnected = !!(dbUser?.googleSyncEnabled && await hasGoogleTokens(dbUser.id));

    // --- Parse Search Params ---
    const {
        q = '',
        view = 'table',
        category = 'real_estate',
        type = '',
        priority = '',
        filter = '',
        sort = 'created_desc',
        source = '',
        agent = '',
        goal = '',
        stage = '',
        district = '',
        propertyRef = '',
        createdPreset = '',
        updatedPreset = '',
        scope = '',
    } = searchParams;
    const effectiveScope = resolveContactScope(access, scope);
    const effectiveView = access.role === 'MEMBER' && effectiveScope === 'location' ? 'table' : view;

    // --- Build Where Clause ---
    const where: any = buildContactVisibilityWhere(access, scope);

    // 1. Category -> Contact Type filter
    const realEstateTypes = ['Lead', 'Contact', 'Tenant'];
    const businessTypes = ['Agent', 'Partner', 'Owner', 'Associate', 'Maintenance', 'Company'];

    if (type) {
        where.contactType = type;
    } else if (q && category !== 'all') {
        // Implicit Scope Expansion: Bypass the category filter during text searches
        // so the user can globally find contacts without hidden filter friction.
    } else if (category === 'real_estate') {
        where.contactType = { in: realEstateTypes };
    } else if (category === 'business') {
        where.contactType = { in: businessTypes };
    } else if (category === 'all') {
        // No contactType filter needed; show all
    }

    // 2. Text Search
    if (q) {
        where.OR = [
            { name: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q, mode: 'insensitive' } },
        ];
    }

    // 3. Priority
    if (priority) {
        where.leadPriority = priority;
    }

    // 4. Quick Filter
    if (filter) {
        const quickCondition = getQuickFilterCondition(filter);
        if (quickCondition) {
            where.AND = [...(where.AND || []), quickCondition];
        }
    }

    // 5. Advanced Filters
    if (source) where.leadSource = source;
    if (agent && effectiveScope === 'location') where.assignedUserId = agent;
    if (goal) where.leadGoal = goal;
    if (stage) where.leadStage = stage;
    if (district && district !== 'Any District') where.requirementDistrict = district;

    // 6. Property Ref (search in interested or emailed arrays)
    if (propertyRef) {
        // Find property ID by reference
        const property = await db.property.findFirst({
            where: { locationId, reference: { contains: propertyRef, mode: 'insensitive' } },
            select: { id: true }
        });
        if (property) {
            where.AND = [
                ...(where.AND || []),
                { OR: [
                    { propertiesInterested: { has: property.id } },
                    { propertiesEmailed: { has: property.id } },
                ] },
            ];
        } else {
            // No matching property found, return empty results
            where.id = 'no-match';
        }
    }

    // 7. Created Date Preset
    if (createdPreset) {
        const dateRange = getDateFromPreset(createdPreset);
        if (dateRange) {
            where.createdAt = dateRange;
        }
    }

    // 8. Updated Date Preset
    if (updatedPreset) {
        const dateRange = getDateFromPreset(updatedPreset);
        if (dateRange) {
            where.updatedAt = dateRange;
        }
    }

    // --- Build Order By ---
    const orderBy = getSortOrder(sort);

    // --- Fetch Data ---
    const contacts = await db.contact.findMany({
        where,
        orderBy,
        include: {
            propertyRoles: { where: { property: { locationId } }, include: { property: true } },
            companyRoles: { where: { company: { locationId } }, include: { company: true } },
            conversations: {
                select: {
                    id: true,
                    ghlConversationId: true,
                    unreadCount: true,
                    deletedAt: true,
                    archivedAt: true,
                    lastMessageAt: true,
                },
                take: 1,
                orderBy: { updatedAt: 'desc' }
            }
        },
    });

    const stageCounts = effectiveView === 'pipeline' ? await db.contact.groupBy({
        by: ['leadStage'],
        where,
        _count: true,
    }) : null;

    const leadSources = await db.leadSource.findMany({
        where: { locationId, isActive: true },
        select: { name: true },
        orderBy: { name: 'asc' }
    });
    const leadSourceNames = leadSources.map(s => s.name);
    const canConfigureContacts = access.role === "ADMIN" && await getRequestAuthRealm() === "estio";
    const manageableContacts = contacts.filter((contact) => canManageContact(access, contact.assignedUserId));

    // Fetch agents (Users with access to this location)
    const agents = await db.user.findMany({
        where: effectiveScope === 'location'
            ? { locations: { some: { id: locationId } }, locationRoles: { some: { locationId } } }
            : { id: access.internalUserId },
        select: { id: true, name: true, email: true },
        orderBy: { name: 'asc' }
    });

    const hasCriteria = Boolean(q || type || priority || filter || source || agent || goal || stage || district || propertyRef || createdPreset || updatedPreset);
    const timeZone = location.timeZone ?? null;

    return (
        <FormPage width="page">
            <header className="fm-page-head">
                <div style={{ display: "grid", gap: "0.25rem" }}>
                    <h1 className="fm-title fm-title--compact">Contacts</h1>
                    <p className="fm-meta">
                        {contacts.length === 0 ? "No contacts shown" : `${contacts.length} ${contacts.length === 1 ? "contact" : "contacts"} shown`}
                        {effectiveScope === 'location' ? " · everyone in this Location" : " · assigned to you"}
                    </p>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                    {canConfigureContacts && <Link href="/settings/contacts" className={formButtonClass({ variant: "surface" })}>Contact settings</Link>}
                    <GoogleContactImportDialogTrigger locationId={locationId} isGoogleConnected={isGoogleConnected} />
                    <AddContactDialog locationId={locationId} leadSources={leadSourceNames} />
                </div>
            </header>

            {q && category !== 'all' && !type && (
                <p className="fm-panel" role="status">
                    Searching all contacts, not only {category === 'business' ? 'business' : 'lead'} contacts. Clear the search to go back to that group.
                </p>
            )}

            <ContactFilters
                leadSources={leadSourceNames}
                agents={agents}
                view={effectiveView}
                isAdmin={canViewLocationContacts(access)}
                scope={effectiveScope}
            />

            {effectiveView === 'pipeline' ? (
                <PipelineBoard
                    contacts={contacts}
                    stageCounts={stageCounts}
                    leadSources={leadSourceNames}
                    isGoogleConnected={isGoogleConnected}
                    isGhlConnected={!!location.ghlAccessToken}
                />
            ) : contacts.length === 0 ? (
                <EmptyState
                    title={hasCriteria ? "No contacts match these filters" : "No contacts yet"}
                    action={hasCriteria
                        ? <Link href="/admin/contacts" className={formButtonClass({ variant: "surface" })}>Clear filters</Link>
                        : undefined}
                >
                    {hasCriteria
                        ? "Change or clear the filters to see more contacts."
                        : "Use Add contact to create the first one, or import them from Google."}
                </EmptyState>
            ) : (
                <>
                <div className="fm-table-wrap fm-table-wrap--cards">
                    <table className="fm-table min-w-[1292px] table-fixed">
                        <caption className="fm-sr">Contacts in the active Location, with contact details, type, roles, score, sync status and actions.</caption>
                        <thead>
                            <tr>
                                <th scope="col" className="w-[144px]">Created</th>
                                <th scope="col" className="w-[180px]">Name</th>
                                <th scope="col" className="w-[220px]">Contact info</th>
                                <th scope="col" className="w-[112px]">Type</th>
                                <th scope="col" className="w-[320px]">Roles and properties</th>
                                <th scope="col" className="w-[96px]">Score</th>
                                <th scope="col" className="w-[120px]">Status</th>
                                <th scope="col" className="fm-sticky fm-sticky-edge right-16 w-[112px]">Conversation</th>
                                <th scope="col" className="fm-sticky fm-sticky-edge right-0 w-16">Edit</th>
                            </tr>
                        </thead>
                        <tbody>
                            {contacts.map((contact, index) => (
                                <ContactRow
                                    key={contact.id}
                                    contact={contact as any}
                                    canManage={canManageContact(access, contact.assignedUserId)}
                                    leadSources={leadSourceNames}
                                    allContacts={manageableContacts as any}
                                    currentIndex={index}
                                    isGoogleConnected={isGoogleConnected}
                                    isGhlConnected={!!location.ghlAccessToken}
                                    timeZone={timeZone}
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
                <ul className="fm-phone-cards" aria-label="Contacts" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {contacts.map((contact) => (
                        <ContactCard
                            key={contact.id}
                            contact={contact as any}
                            canManage={canManageContact(access, contact.assignedUserId)}
                            leadSources={leadSourceNames}
                            isGoogleConnected={isGoogleConnected}
                            isGhlConnected={!!location.ghlAccessToken}
                            timeZone={timeZone}
                        />
                    ))}
                </ul>
                </>
            )}
        </FormPage>
    );
}
