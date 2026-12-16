import { FormButtonLink } from "@/components/form/button";
import { getSubstoLocationActor } from "@/lib/locations/substo-locations";
import { requireSettingsContext } from "../_components/context";
import { SettingsCard, SettingsPage, SettingsRow } from "../_components/settings-ui";
import { RenameLocationForm } from "../_components/substo-location-forms";

export const metadata = { title: "General settings" };

export default async function GeneralSettingsPage() {
  const { app, access } = await requireSettingsContext();
  if (!access) return null;
  const actor = app === "substo" ? await getSubstoLocationActor() : null;
  const profileHref = app === "substo" ? "/studio/onboarding?update=1" : "/admin/onboarding?update=1";
  const isAdmin = actor ? actor.role === "ADMIN" : access.role === "ADMIN";

  return <SettingsPage title="General" lead="The basics of this brand.">
    <SettingsCard id="business-profile" title="Business profile" help="Business details, offer, market and brand used across CRM, Studio, website and AI.">
      <SettingsRow label="Review and update your profile">
        <FormButtonLink href={profileHref} variant="secondary">Open business profile</FormButtonLink>
      </SettingsRow>
    </SettingsCard>
    <SettingsCard id="name" title="Name" help={actor
      ? (actor.role === "ADMIN" ? "Shown to your team in CRM and Studio." : "Only brand admins can rename the brand.")
      : "Shown to your team in CRM and Studio."}>
      {actor
        ? <RenameLocationForm locationId={actor.locationId} name={actor.locationName} disabled={!isAdmin} />
        : <p className="fm-body">{access.locationName}</p>}
    </SettingsCard>
  </SettingsPage>;
}
