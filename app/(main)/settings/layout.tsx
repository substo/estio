import { Suspense, type ReactNode } from "react";
import { FormButtonLink } from "@/components/form/button";
import { EmptyState, FormPage } from "@/components/form/content";
import { StudioTenantProvider } from "@/app/(main)/studio/_components/studio-tenant-context";
import { requireSettingsContext } from "./_components/context";
import { visibleSettingsSections } from "./_components/sections";
import { getStudioShellData } from "@/app/(main)/studio/_components/studio-shell-data";
import { SettingsShell } from "./_components/settings-nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

/** Settings shared by CRM and Studio: one Location, one section nav, and a way back to the product the person came from. */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const { app, access, tenantHost } = await requireSettingsContext();
  const shell = await getStudioShellData();
  const content = access ? <StudioTenantProvider locationId={access.locationId}>{children}</StudioTenantProvider>
    : <FormPage width="form">
      <EmptyState title="Select a Location" action={<FormButtonLink variant="primary" href={app === "substo" ? "/studio/select" : "/select-location"}>Select Location</FormButtonLink>}>
        Settings belong to a Location. Pick one to see its settings.
      </EmptyState>
    </FormPage>;
  if (!shell) return <div className="p-4">{content}</div>;
  return <Suspense>
    <SettingsShell shell={shell} tenantHost={tenantHost} sections={visibleSettingsSections(app, access?.role ?? null, tenantHost, Boolean(shell.impersonation))}>
      {content}
    </SettingsShell>
  </Suspense>;
}
