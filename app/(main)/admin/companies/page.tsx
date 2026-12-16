import { AddCompanyDialog, AddDeveloperCompanyDialog } from "./_components/add-company-dialog";
import { DeleteCompanyDialog } from "./_components/delete-company-dialog";
import { EditCompanyDialog } from "./_components/edit-company-dialog";
import { CompanyFilters } from "./_components/company-filters";
import { listCompanies, safeCompanyWebsite } from "@/lib/companies/repository";
import Link from "next/link";
import db from "@/lib/db";
import { EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { buildContactVisibilityWhere, getActiveContactsAccess } from "@/lib/contacts/active-location-access";

export default async function CompaniesPage(props: { searchParams: Promise<{ q?: string; type?: string; hasRole?: string }> }) {
    const searchParams = await props.searchParams;
    const access = await getActiveContactsAccess();
    if (!access) return <FormPage width="narrow"><EmptyState title="You cannot open companies">Sign in again, or ask a Location admin for access.</EmptyState></FormPage>;
    const locationId = access.locationId;
    const timeZone = (await db.location.findUnique({ where: { id: locationId }, select: { timeZone: true } }))?.timeZone ?? null;

    const companies = await listCompanies({
        locationId,
        contactVisibilityWhere: buildContactVisibilityWhere(access, 'location'),
        q: searchParams.q,
        type: searchParams.type,
        hasRole: searchParams.hasRole,
    });

    const hasCriteria = Boolean(searchParams.q || searchParams.type || searchParams.hasRole);

    return (
        <FormPage width="page">
            <header className="fm-page-head">
                <div style={{ display: "grid", gap: "0.25rem" }}>
                    <h1 className="fm-title fm-title--compact">Companies</h1>
                    <p className="fm-meta">{companies.length === 0 ? "No companies shown" : `${companies.length} ${companies.length === 1 ? "company" : "companies"} shown`}</p>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                    <AddDeveloperCompanyDialog />
                    <AddCompanyDialog />
                </div>
            </header>

            <CompanyFilters />

            {companies.length === 0 ? (
                <EmptyState
                    title={hasCriteria ? "No companies match these filters" : "No companies yet"}
                    action={hasCriteria ? <Link href="/admin/companies" className={formButtonClass({ variant: "surface" })}>Clear filters</Link> : undefined}
                >
                    {searchParams.q
                        ? `Nothing matches "${searchParams.q}". Check the spelling or clear the search.`
                        : hasCriteria
                            ? "Change or clear the filters to see more companies."
                            : "Use Add company to create the first one."}
                </EmptyState>
            ) : (
                <div className="fm-table-wrap">
                    <table className="fm-table min-w-[900px]">
                        <caption className="fm-sr">Companies in the active Location, including contact details, types, linked roles, and actions.</caption>
                        <thead>
                            <tr>
                                <th scope="col">Created</th>
                                <th scope="col">Name</th>
                                <th scope="col">Contact info</th>
                                <th scope="col">Type</th>
                                <th scope="col">Roles and properties</th>
                                <th scope="col">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {companies.map((company) => (
                                <tr key={company.id}>
                                    <td><StudioTime value={company.createdAt} timeZone={timeZone} style="date" /></td>
                                    <td><Link href={`/admin/companies/${encodeURIComponent(company.id)}/view`} className="fm-link-strong">{company.name}</Link></td>
                                    <td>
                                        <div className="flex flex-col">
                                            {company.email && <span>{company.email}</span>}
                                            {company.phone && <span className="fm-meta">{company.phone}</span>}
                                            {company.website && (safeCompanyWebsite(company.website) ? (
                                                <a href={safeCompanyWebsite(company.website)!} target="_blank" rel="noopener noreferrer" className="fm-link fm-meta">
                                                    {company.website.replace(/^https?:\/\//, '')}<span className="fm-sr"> (opens in a new tab)</span>
                                                </a>
                                            ) : <span className="fm-meta">{company.website}</span>)}
                                            {!company.email && !company.phone && !company.website && <span className="fm-meta">No contact details</span>}
                                        </div>
                                    </td>
                                    <td>{company.type ? <span className="fm-tag">{company.type}</span> : <span className="fm-meta">Not set</span>}</td>
                                    <td>
                                        <div className="flex flex-col gap-1">
                                            {company.propertyRoles.map((r) => (
                                                <span key={r.id} className="fm-meta">
                                                    <span className="font-semibold">{r.role}:</span> {r.property.title}
                                                </span>
                                            ))}
                                            {company.contactRoles.map((r) => (
                                                <span key={r.id} className="fm-meta">
                                                    <span className="font-semibold">{r.role}:</span> {r.contact.name}
                                                </span>
                                            ))}
                                            {company.propertyRoles.length === 0 && company.contactRoles.length === 0 && (
                                                <span className="fm-meta">No roles yet</span>
                                            )}
                                        </div>
                                    </td>
                                    <td>
                                        <div className="flex items-center gap-1">
                                            <EditCompanyDialog company={company} />
                                            <DeleteCompanyDialog
                                                company={{
                                                    id: company.id,
                                                    name: company.name,
                                                    propertyRoleCount: company.propertyRoles.length,
                                                    contactRoleCount: company.contactRoles.length,
                                                    feedCount: company.feeds.length,
                                                }}
                                            />
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </FormPage>
    );
}
