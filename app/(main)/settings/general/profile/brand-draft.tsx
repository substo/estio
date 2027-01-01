import { notFound } from "next/navigation";
import { FormButtonLink } from "@/components/form/button";
import { brandDraftHref } from "@/lib/website/brand-draft";
import { brandDraftScope, openBrandDraft } from "@/lib/website/brand-draft-service";
import { SettingsPage } from "../../_components/settings-ui";
import { BrandDraftEditor } from "./brand-draft-editor";

export async function BrandDraftLink({ locationId }: { locationId: string }) {
  if ((await brandDraftScope())?.locationId !== locationId) return null;
  return <FormButtonLink href={brandDraftHref}>Private brand draft</FormButtonLink>;
}

export async function BrandDraftPage({ locationId }: { locationId: string }) {
  const snapshot = await openBrandDraft(locationId);
  if (!snapshot) notFound();
  return <SettingsPage title="Private brand draft"
    crumbs={[{ label: "General", href: "/settings/general" }, { label: "Business profile", href: "/settings/general/profile" }, { label: "Private brand draft" }]}
    lead="Only admins of this business can open this draft. Saving leaves your business profile and live website unchanged.">
    <BrandDraftEditor key={JSON.stringify(snapshot.scope)} {...snapshot} />
  </SettingsPage>;
}
