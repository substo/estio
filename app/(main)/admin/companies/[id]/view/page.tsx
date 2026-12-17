import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import Link from "next/link";
import { Globe, Mail, Phone } from "lucide-react";

import db from "@/lib/db";
import { safeCompanyWebsite } from "@/lib/companies/repository";
import { buildContactVisibilityWhere, getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { Crumbs, EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { DeleteCompanyDialog } from "../../_components/delete-company-dialog";
import { FeedManager } from "../../_components/feed-manager";

export const dynamic = "force-dynamic";

export default async function CompanyViewPage(props: {
    params: Promise<{ id: string }>;
}) {
    const realm = await getRequestAuthRealm();
    const { id } = await props.params;

    const access = await getActiveContactsAccess();
    if (!access) return <FormPage width="narrow"><EmptyState title="You cannot open this company">Sign in again, or ask a Location admin for access.</EmptyState></FormPage>;
    const locationId = access.locationId;
    const contactVisibilityWhere = buildContactVisibilityWhere(access, 'location');

    const company = await db.company.findFirst({
        where: {
            id,
            locationId,
        },
        include: {
            propertyRoles: {
                where: { property: { locationId } },
                include: {
                    property: {
                        select: {
                            id: true,
                            title: true,
                            reference: true,
                            city: true,
                        },
                    },
                },
                orderBy: [{ role: "asc" }, { createdAt: "desc" }],
            },
            contactRoles: {
                where: { contact: contactVisibilityWhere },
                include: {
                    contact: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            phone: true,
                            contactType: true,
                        },
                    },
                },
                orderBy: [{ role: "asc" }, { createdAt: "desc" }],
            },
            feeds: {
                select: {
                    id: true,
                    url: true,
                    format: true,
                    lastSyncAt: true,
                    isActive: true,
                },
                orderBy: { createdAt: "desc" },
            },
            _count: { select: { feeds: true } },
        },
    });

    if (!company) {
        return <FormPage width="narrow"><EmptyState title="Company not found" action={<Link href="/admin/companies" className={formButtonClass({ variant: "surface" })}>Back to companies</Link>}>It may have been deleted.</EmptyState></FormPage>;
    }

    const safeWebsite = safeCompanyWebsite(company.website);

    const timeZone = (await db.location.findUnique({ where: { id: locationId }, select: { timeZone: true } }))?.timeZone ?? null;

    return (
        <FormPage width="page">
            <Crumbs items={[{ label: "Companies", href: "/admin/companies" }, { label: company.name }]} />
            <header className="fm-page-head">
                <div style={{ display: "grid", gap: "0.35rem" }}>
                    <h1 className="fm-title fm-title--compact">{company.name}</h1>
                    <p className="fm-meta">
                        <span className="fm-tag">{company.type || "Company"}</span>
                        {" "}Added <StudioTime value={company.createdAt} timeZone={timeZone} style="date" />
                    </p>
                </div>
                <DeleteCompanyDialog
                    triggerVariant="button"
                    company={{
                        id: company.id,
                        name: company.name,
                        propertyRoleCount: company.propertyRoles.length,
                        contactRoleCount: company.contactRoles.length,
                        feedCount: company._count.feeds,
                    }}
                    redirectTo="/admin/companies"
                />
            </header>

            <section className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }} aria-label="Contact details">
                <h2 className="fm-h3">Contact details</h2>
                {company.email || company.phone || company.website ? (
                    <dl className="fm-kv-grid">
                        {company.email ? <div className="fm-kv"><dt><Mail aria-hidden="true" className="inline h-4 w-4" /> Email</dt><dd>{company.email}</dd></div> : null}
                        {company.phone ? <div className="fm-kv"><dt><Phone aria-hidden="true" className="inline h-4 w-4" /> Phone</dt><dd>{company.phone}</dd></div> : null}
                        {company.website ? (
                            <div className="fm-kv">
                                <dt><Globe aria-hidden="true" className="inline h-4 w-4" /> Website</dt>
                                <dd>
                                    {safeWebsite ? (
                                        <a href={safeWebsite} target="_blank" rel="noopener noreferrer" className="fm-link">
                                            {company.website}<span className="fm-sr"> (opens in a new tab)</span>
                                        </a>
                                    ) : company.website}
                                </dd>
                            </div>
                        ) : null}
                    </dl>
                ) : <p className="fm-meta">No contact details saved yet. Use Edit on the company list to add them.</p>}
            </section>

            {realm === "estio" ? <section className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }} aria-label="XML feeds">
                <h2 className="fm-h3">XML feeds</h2>
                <FeedManager companyId={company.id} initialFeeds={company.feeds} timeZone={timeZone} />
            </section> : null}

            {realm === "estio" ? <section className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }} aria-label="Property links">
                <h2 className="fm-h3">Properties</h2>
                {company.propertyRoles.length === 0 ? (
                    <p className="fm-meta">No properties linked to this company yet.</p>
                ) : (
                    <ul className="fm-list">
                        {company.propertyRoles.map((role) => (
                            <li key={role.id} className="flex items-center justify-between gap-3 py-2">
                                <Link
                                    href={`/admin/properties/${encodeURIComponent(role.property.id)}/view`}
                                    className="fm-link truncate"
                                    title={role.property.title}
                                >
                                    {role.property.reference || role.property.title}
                                </Link>
                                <span className="fm-tag shrink-0">{role.role}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </section> : null}

            <section className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }} aria-label="Contact links">
                <h2 className="fm-h3">Contacts</h2>
                {company.contactRoles.length === 0 ? (
                    <p className="fm-meta">No contacts linked to this company yet.</p>
                ) : (
                    <ul className="fm-list">
                        {company.contactRoles.map((role) => (
                            <li key={role.id} className="grid gap-1 py-2">
                                <div className="flex items-center justify-between gap-3">
                                    <Link
                                        href={`/admin/contacts/${encodeURIComponent(role.contact.id)}/view`}
                                        className="fm-link truncate"
                                        title={role.contact.name || role.contact.email || role.contact.phone || "Contact"}
                                    >
                                        {role.contact.name || role.contact.email || role.contact.phone || "Unnamed contact"}
                                    </Link>
                                    <span className="fm-tag shrink-0">{role.role}</span>
                                </div>
                                <div className="fm-meta flex flex-wrap gap-2">
                                    {role.contact.contactType ? <span>{role.contact.contactType}</span> : null}
                                    {role.contact.email ? <span>{role.contact.email}</span> : null}
                                    {role.contact.phone ? <span>{role.contact.phone}</span> : null}
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </FormPage>
    );
}
