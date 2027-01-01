import { BrandDraftLink, BrandDraftPage } from "./brand-draft";
import { OnboardingPage } from "@/components/onboarding/onboarding-page";
import { requireSettingsContext } from "../../_components/context";
import { SettingsBreadcrumb } from "../../_components/settings-breadcrumb";

export const metadata = { title: "Business profile" };

export default async function BusinessProfileSettings({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  const { locationId } = await requireSettingsContext();
  if (!locationId) return null;
  if ((await searchParams)?.draft === "brand") return <BrandDraftPage locationId={locationId} />;
  return <>
    <div className="fm-page-head">
      <SettingsBreadcrumb title="Business profile" items={[
        { label: "General", href: "/settings/general" }, { label: "Business profile" },
      ]} />
      <BrandDraftLink locationId={locationId} />
    </div>
    <OnboardingPage locationId={locationId} homeHref="/settings/general" updateMode />
  </>;
}
