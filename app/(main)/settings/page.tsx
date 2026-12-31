import { auth } from "@clerk/nextjs/server";
import { requireSettingsContext } from "./_components/context";
import { visibleSettingsSections } from "./_components/sections";
import { SettingsDirectory } from "./_components/settings-directory";

export const metadata = { title: "Settings" };

export default async function SettingsIndexPage() {
  const { app, access, tenantHost } = await requireSettingsContext();
  if (!access) return null;
  const sections = visibleSettingsSections(app, access.role, tenantHost, Boolean((await auth()).actor));
  return <SettingsDirectory title="Settings" lead={access.locationName} items={sections} />;
}
