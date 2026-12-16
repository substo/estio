"use client";

import { updateSubmissionsConfig } from "@/app/(main)/admin/content/actions";
import { ConfigPageForm } from "../_components/config-page-form";

const defaults = {
  title: "My Submissions",
  emptyTitle: "No submissions yet",
  emptyBody: "You haven't submitted any properties yet. Click 'List Your Property' to get started.",
  headerStyle: "solid",
  heroImage: "",
};

/** Edit the public submissions page: title, search-engine text, header and the text shown when a visitor has sent nothing. */
export function SubmissionsPageForm({ config, siteConfig }: { config: any; siteConfig: any }) {
  const current = { ...defaults, ...config };
  return <ConfigPageForm
    action={updateSubmissionsConfig}
    locationId={siteConfig.locationId}
    siteConfig={siteConfig}
    saveLabel="Save Submissions page"
    headerStyle={current.headerStyle || "solid"}
    heroImage={current.heroImage || ""}
    sections={[
      { heading: "General", header: true, fields: [{ name: "title", label: "Page title", defaultValue: current.title, placeholder: defaults.title }] },
      { heading: "Search engines", fields: [
        { name: "metaTitle", label: "Meta title", defaultValue: current.metaTitle, placeholder: "My Submissions | Brand name" },
        { name: "metaDescription", label: "Meta description", defaultValue: current.metaDescription, placeholder: "View your submitted properties", multiline: true },
      ] },
      { heading: "When there are no submissions", lead: "Shown when a visitor has not submitted a property.", fields: [
        { name: "emptyTitle", label: "Title", defaultValue: current.emptyTitle, placeholder: defaults.emptyTitle },
        { name: "emptyBody", label: "Text", defaultValue: current.emptyBody, multiline: true },
      ] },
    ]}
  />;
}
