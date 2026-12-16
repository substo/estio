import { EmptyState, FormPage } from "@/components/form/content";
import { getLocationContext } from "@/lib/auth/location-context";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { getEditorWebsiteConfig } from "@/lib/website/editor-config";
import { homeSectionBlocks } from "@/lib/website/home-sections";
import { ContentHead } from "../_components/content-head";
import { HomePageForm } from "./home-page-form";

export default async function AdminHomePage() {
    const orgId = (await getLocationContext())?.id;

    if (!orgId) return <FormPage width="narrow"><EmptyState title="This page could not be opened">The Location was not found. Reload the page, or choose a Location again.</EmptyState></FormPage>;

    const realEstateEnabled = await getRequestAuthRealm() !== "substo";
    const siteConfig = await getEditorWebsiteConfig(orgId);
    const blocks = homeSectionBlocks(siteConfig, realEstateEnabled);

    return (
        <FormPage width="form" frame={false}>
            <ContentHead
                crumbs={[{ label: "Pages", href: "/admin/content/pages" }, { label: "Home" }]}
                title="Edit home page"
                lead="Choose which sections your public home page shows, and put them in order."
            />
            <HomePageForm initialBlocks={blocks} siteConfig={siteConfig} realEstateEnabled={realEstateEnabled} />
        </FormPage>
    );
}
