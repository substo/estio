import { OnboardingPage } from "@/components/onboarding/onboarding-page";
import { requireSettingsContext } from "../../_components/context";
import { SettingsBreadcrumb } from "../../_components/settings-breadcrumb";

export const metadata = { title: "Business profile" };

export default async function BusinessProfileSettings() {
  const { locationId } = await requireSettingsContext();
  if (!locationId) return null;
  return <>
    <SettingsBreadcrumb title="Business profile" items={[
      { label: "General", href: "/settings/general" }, { label: "Business profile" },
    ]} />
    <OnboardingPage locationId={locationId} homeHref="/settings/general" updateMode />
  </>;
}
