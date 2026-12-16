"use client";

import { updateFavoritesConfig } from "@/app/(main)/admin/content/actions";
import { ConfigPageForm } from "../_components/config-page-form";

const defaults = {
  title: "My Favorites",
  emptyTitle: "No favorites yet",
  emptyBody: "Start exploring properties and tap the heart icon to save them here for easy access.",
  headerStyle: "solid",
  heroImage: "",
};

/** Edit the public favorites page: its title, header and the text shown when a visitor has no favorites. */
export function FavoritesPageForm({ config, siteConfig }: { config: any; siteConfig: any }) {
  const current = { ...defaults, ...config };
  return <ConfigPageForm
    action={updateFavoritesConfig}
    locationId={siteConfig.locationId}
    siteConfig={siteConfig}
    saveLabel="Save Favorites page"
    headerStyle={current.headerStyle || "solid"}
    heroImage={current.heroImage || ""}
    sections={[
      { heading: "General", header: true, fields: [{ name: "title", label: "Page title", defaultValue: current.title, placeholder: defaults.title }] },
      { heading: "When there are no favorites", lead: "Shown when a visitor has not saved any property.", fields: [
        { name: "emptyTitle", label: "Title", defaultValue: current.emptyTitle, placeholder: defaults.emptyTitle },
        { name: "emptyBody", label: "Text", defaultValue: current.emptyBody, multiline: true },
      ] },
    ]}
  />;
}
