"use client";

import { updateSearchConfig } from "@/app/(main)/admin/content/actions";
import { ConfigPageForm } from "../_components/config-page-form";

const defaults = {
  metaTitle: "Search Properties",
  metaDescription: "Find your dream property from our extensive listings.",
  emptyTitle: "No properties found",
  emptyBody: "Try adjusting your search criteria.",
};

/** Edit the public property search page: search-engine text, header and the text shown when nothing matches. */
export function SearchPageForm({ config, siteConfig }: { config: any; siteConfig: any }) {
  const current = { ...defaults, ...config };
  return <ConfigPageForm
    action={updateSearchConfig}
    locationId={siteConfig.locationId}
    siteConfig={siteConfig}
    saveLabel="Save Search page"
    headerStyle={current.headerStyle || "solid"}
    heroImage={current.heroImage || ""}
    sections={[
      { heading: "Search engines", fields: [
        { name: "metaTitle", label: "Meta title", defaultValue: current.metaTitle, placeholder: defaults.metaTitle, hint: "Shown in the browser tab and in search results." },
        { name: "metaDescription", label: "Meta description", defaultValue: current.metaDescription, multiline: true },
      ] },
      { heading: "Header", header: true, fields: [] },
      { heading: "When nothing matches", lead: "Shown when no property fits the visitor's search.", fields: [
        { name: "emptyTitle", label: "Title", defaultValue: current.emptyTitle, placeholder: defaults.emptyTitle },
        { name: "emptyBody", label: "Text", defaultValue: current.emptyBody },
      ] },
    ]}
  />;
}
