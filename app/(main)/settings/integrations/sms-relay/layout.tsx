import { SettingsBreadcrumb } from "../../_components/settings-breadcrumb";
import type { ReactNode } from "react";
import { FormPage } from "@/components/form/content";

/** The device page draws its own header and tables. This layout gives it the shared Form page column and a way back. */
export default function SmsRelayLayout({ children }: { children: ReactNode }) {
  return <FormPage width="page">
    <SettingsBreadcrumb title="Connected devices" items={[{ label: "Integrations", href: "/settings/integrations" }, { label: "Connected devices" }]} />
    {children}
  </FormPage>;
}
