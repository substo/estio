import { EmptyState, FormPage } from "@/components/form/content";
import { getLocationContext } from "@/lib/auth/location-context";
import { getLocationConfig } from "@/lib/location-config/service";
import { ContentHead } from "../_components/content-head";
import { SearchPageForm } from "./search-form";

export default async function AdminSearchPage() {
  const orgId = (await getLocationContext())?.id;
  const siteConfig = orgId ? await getLocationConfig(orgId) : null;

  if (!orgId || !siteConfig) {
    return <FormPage width="narrow"><EmptyState title="This page could not be opened">The Location or its website settings were not found. Reload the page, or choose a Location again.</EmptyState></FormPage>;
  }

  const config = (siteConfig as any).searchConfig || {};

  return (
    <FormPage width="form">
      <ContentHead
        crumbs={[{ label: "Pages", href: "/admin/content/pages" }, { label: "Search" }]}
        title="Edit search page"
        lead="Set the search-engine text, header and no-results text of the public property search page."
      />
      <SearchPageForm config={config} siteConfig={siteConfig} />
    </FormPage>
  );
}
