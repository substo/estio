import { FormButtonLink } from "@/components/form/button";
import { notFound } from "next/navigation";
import { FormPage } from "@/components/form/content";
import { getEditorWebsiteConfig } from "@/lib/website/editor-config";
import { isKnowledgeWebsiteReservation } from "@/lib/website/knowledge-publication-policy";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import db from "@/lib/db";
import { ContentHead } from "../../_components/content-head";
import { PageForm } from "../_components/page-form";

export default async function PageEditor(props: { params: Promise<{ id: string }> }) {
    const params = await props.params;
    if (isKnowledgeWebsiteReservation(params.id)) notFound();
    const { location, role } = await resolveActiveLocation();

    if (!location) return null;
    const orgId = location.id;

    let page = null;
    if (params.id !== "new") {
        page = await db.contentPage.findFirst({ where: { id: params.id, locationId: orgId } });
        if (!page) notFound();
    }

    const siteConfig = await getEditorWebsiteConfig(orgId);

    return (
        <FormPage width="page" frame={false}>
            <ContentHead crumbs={[{ label: "Pages", href: "/admin/content/pages" }, { label: page ? page.title : "New page" }]} title={page ? "Edit page" : "New page"}
                actions={page && <FormButtonLink href={`/admin/content/pages/${page.id}/preview`} target="_blank" rel="noopener noreferrer" variant="surface">Preview saved page</FormButtonLink>} />
            <PageForm initialData={page} siteConfig={siteConfig} locationId={orgId} realm={location.authRealm} canCreateRedirect={role === "ADMIN"} />
        </FormPage>
    );
}
