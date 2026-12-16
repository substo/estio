import { EmptyState, FormPage } from "@/components/form/content";
import { getLocationContext } from "@/lib/auth/location-context";
import { getLocationConfig } from "@/lib/location-config/service";
import { ContentHead } from "../_components/content-head";
import { FavoritesPageForm } from "./favorites-form";

export default async function AdminFavoritesPage() {
  const orgId = (await getLocationContext())?.id;
  const siteConfig = orgId ? await getLocationConfig(orgId) : null;

  if (!orgId || !siteConfig) {
    return <FormPage width="narrow"><EmptyState title="This page could not be opened">The Location or its website settings were not found. Reload the page, or choose a Location again.</EmptyState></FormPage>;
  }

  const config = (siteConfig as any).favoritesConfig || {};

  return (
    <FormPage width="form">
      <ContentHead
        crumbs={[{ label: "Pages", href: "/admin/content/pages" }, { label: "Favorites" }]}
        title="Edit favorites page"
        lead="Set the title, header and empty-state text of the public favorites page."
      />
      <FavoritesPageForm config={config} siteConfig={siteConfig} />
    </FormPage>
  );
}
