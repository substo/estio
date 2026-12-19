import type { ReactNode } from "react";
import { FormPage } from "@/components/form/content";
import { requireSettingsContext } from "../_components/context";
import { WebsiteSettingsNav } from "./website-settings-nav";

export default async function WebsiteSettingsLayout({ children }: { children: ReactNode }) {
  const { access } = await requireSettingsContext();
  if (!access) return null;
  return <FormPage width="form" frame={false}>
    <h1 className="fm-title fm-title--compact">Website settings</h1>
    <WebsiteSettingsNav />
    {children}
  </FormPage>;
}
