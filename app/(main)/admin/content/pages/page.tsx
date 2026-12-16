import Link from "next/link";
import { ExternalLink, Pencil, Plus } from "lucide-react";
import { getLocationConfig } from "@/lib/location-config/service";
import { isKnowledgeWebsiteReservation } from "@/lib/website/knowledge-publication-policy";
import { sitePath } from "@/lib/substo-sites/policy";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { getLocationContext } from "@/lib/auth/location-context";
import db from "@/lib/db";
import { EmptyState, FormPage } from "@/components/form/content";
import { FormButtonLink } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { deletePage } from "@/app/(main)/admin/content/actions";
import { ContentHead } from "../_components/content-head";
import { liveBase } from "../_components/content-text";
import { DeleteContentButton } from "../_components/content-client";

/** Pages every Estio website has. They are edited here but cannot be removed. */
const SYSTEM_PAGES = [
    { name: "Home", path: "/", edit: "/admin/content/home" },
    { name: "Favorites", path: "/favorites", edit: "/admin/content/favorites" },
    { name: "Submissions", path: "/submissions", edit: "/admin/content/submissions" },
    { name: "Search", path: "/properties/search", edit: "/admin/content/search" },
] as const;

type Row = {
    key: string;
    name: string;
    path: string;
    kind: "system" | "page" | "knowledge";
    published: boolean;
    updatedAt?: Date;
    editHref?: string;
    liveHref?: string;
    pageId?: string;
};

export default async function PagesListPage() {
    const realm = await getRequestAuthRealm();
    const orgId = (await getLocationContext())?.id;

    if (!orgId) return <FormPage width="narrow"><EmptyState title="This page could not be opened">The Location was not found. Reload the page, or choose a Location again.</EmptyState></FormPage>;

    const [pages, siteConfig, location] = await Promise.all([
        db.contentPage.findMany({ where: { locationId: orgId }, orderBy: { updatedAt: "desc" } }),
        getLocationConfig(orgId),
        db.location.findUnique({ where: { id: orgId }, select: { timeZone: true } }),
    ]);
    const timeZone = location?.timeZone ?? null;

    const substoBase = siteConfig?.substoSitePublished && siteConfig.substoSiteSlug ? sitePath(siteConfig.substoSiteSlug) : null; // "" is the platform site (root of substo.com)
    const base = liveBase(siteConfig?.domain || "your-domain.com");

    const rows: Row[] = [
        ...(realm === "estio" ? SYSTEM_PAGES.map((p): Row => ({ key: `system-${p.name}`, name: p.name, path: p.path, kind: "system", published: true, editHref: p.edit, liveHref: `${base}${p.path}` })) : []),
        ...pages.map((page): Row => {
            if (isKnowledgeWebsiteReservation(page.id)) return { key: page.id, name: "Knowledge publication", path: `/${page.slug}`, kind: "knowledge", published: true };
            const liveHref = realm === "estio" && page.published ? `${base}/${page.slug}`
                : realm === "substo" && substoBase !== null && page.published ? (substoBase + (page.slug === "home" ? "" : `/${encodeURIComponent(page.slug)}`)) || "/"
                : undefined;
            return { key: page.id, name: page.title, path: `/${page.slug}`, kind: "page", published: page.published, updatedAt: page.updatedAt, editHref: `/admin/content/pages/${page.id}`, liveHref, pageId: page.id };
        }),
    ];
    const ownPages = pages.filter((p) => !isKnowledgeWebsiteReservation(p.id)).length;

    const actions = (row: Row) => row.kind === "knowledge"
        ? <span className="fm-meta">Managed in Knowledge</span>
        : <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
            {row.editHref ? <FormButtonLink href={row.editHref} variant="ghost" size="icon-sm" title={`Edit ${row.name}`} icon={<Pencil aria-hidden="true" />}><span className="fm-sr">Edit {row.name}</span></FormButtonLink> : null}
            {row.liveHref ? <FormButtonLink href={row.liveHref} target="_blank" rel="noopener noreferrer" variant="ghost" size="icon-sm" title={`View ${row.name} live`} icon={<ExternalLink aria-hidden="true" />}><span className="fm-sr">View {row.name} live (opens in a new tab)</span></FormButtonLink> : null}
            {row.pageId ? <DeleteContentButton kind="page" name={row.name} remove={deletePage.bind(null, row.pageId)} consequence="Its address will stop working." /> : null}
        </div>;

    return (
        <FormPage width="page">
            <ContentHead
                title="Pages"
                lead={ownPages === 0 ? "Your website pages" : `${ownPages} custom ${ownPages === 1 ? "page" : "pages"}`}
                actions={<FormButtonLink href="/admin/content/pages/new" variant="primary" icon={<Plus aria-hidden="true" />}>Create page</FormButtonLink>}
            />

            {realm === "substo" ? <p className="fm-meta"><Link className="fm-link" href="/admin/content/website">Manage brand website</Link>{substoBase ? ". Your published pages are public." : ". Publish the brand website to make published pages public."}</p> : null}

            {rows.length > 0 ? <>
                <div className="fm-table-wrap fm-table-wrap--cards">
                    <table className="fm-table">
                        <caption className="fm-sr">Website pages, with address, status and actions.</caption>
                        <thead><tr><th scope="col">Title</th><th scope="col">Address</th><th scope="col">Status</th><th scope="col">Updated</th><th scope="col"><span className="fm-sr">Actions</span></th></tr></thead>
                        <tbody>
                            {rows.map((row) => <tr key={row.key}>
                                <td>
                                    {row.editHref ? <Link href={row.editHref} className="fm-link-strong">{row.name}</Link> : <strong>{row.name}</strong>}
                                    {row.kind === "system" ? <> <span className="fm-tag">Built in</span></> : null}
                                </td>
                                <td className="fm-meta">{row.path}</td>
                                <td>{row.kind === "knowledge" ? <span className="fm-tag">Knowledge</span> : <span className={row.published ? "fm-tag fm-tag--ok" : "fm-tag"}>{row.published ? "Published" : "Draft"}</span>}</td>
                                <td className="fm-meta">{row.updatedAt ? <StudioTime value={row.updatedAt} timeZone={timeZone} style="date" /> : "—"}</td>
                                <td>{actions(row)}</td>
                            </tr>)}
                        </tbody>
                    </table>
                </div>
                <ul className="fm-phone-cards" aria-label="Website pages" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                    {rows.map((row) => <li key={row.key} className="fm-panel">
                        <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "flex-start" }}>
                            <div style={{ minWidth: 0 }}>
                                {row.editHref ? <Link href={row.editHref} className="fm-link-strong">{row.name}</Link> : <strong>{row.name}</strong>}
                                <p className="fm-meta" style={{ overflowWrap: "anywhere" }}>{row.path}</p>
                            </div>
                            {row.kind === "knowledge" ? <span className="fm-tag">Knowledge</span> : <span className={row.published ? "fm-tag fm-tag--ok" : "fm-tag"}>{row.published ? "Published" : "Draft"}</span>}
                        </div>
                        {row.updatedAt ? <p className="fm-meta">Updated <StudioTime value={row.updatedAt} timeZone={timeZone} style="date" /></p> : null}
                        {actions(row)}
                    </li>)}
                </ul>
            </> : null}

            {ownPages === 0 ? (
                <EmptyState title="No custom pages yet" action={<FormButtonLink href="/admin/content/pages/new" variant="primary">Create the first page</FormButtonLink>}>
                    Add pages such as About or Contact. They appear on your website once you publish them.
                </EmptyState>
            ) : null}
        </FormPage>
    );
}
