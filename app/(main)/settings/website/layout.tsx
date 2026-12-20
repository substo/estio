import { SettingsBreadcrumb } from "../_components/settings-breadcrumb";
import type { ReactNode } from "react";
import { FormPage } from "@/components/form/content";
import { requireSettingsContext } from "../_components/context";
import { WebsiteSettingsNav } from "./website-settings-nav";

export default async function WebsiteSettingsLayout({ children }: { children: ReactNode }) {
  const { access } = await requireSettingsContext();
  if (!access) return null;
  return <FormPage width="form" frame={false}>
    <SettingsBreadcrumb title="Website">
      <h1 className="fm-title fm-title--compact">Website settings</h1>
    </SettingsBreadcrumb>
    <WebsiteSettingsNav />
    {children}
  </FormPage>;
}
