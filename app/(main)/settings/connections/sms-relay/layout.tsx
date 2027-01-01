import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { requireSettingsContext } from "../../_components/context";
import { SettingsBreadcrumb } from "../../_components/settings-breadcrumb";
import type { ReactNode } from "react";
import { FormPage } from "@/components/form/content";

/** The device page draws its own header and tables. This layout gives it the shared Form page column and a way back. */
export default async function SmsRelayLayout({ children }: { children: ReactNode }) {
  const { access } = await requireSettingsContext();
  if (access?.role !== "ADMIN" || (await auth()).actor) notFound();
  return <FormPage width="page">
    <SettingsBreadcrumb title="SMS Relay" items={[{ label: "Connections", href: "/settings/connections" }, { label: "SMS Relay" }]} />
    {children}
  </FormPage>;
}
