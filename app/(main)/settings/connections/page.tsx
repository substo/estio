import { auth } from "@clerk/nextjs/server";
import { isGhlIntegrationEnabled } from "@/lib/ghl/integration-gate";
import { requireSettingsContext } from "../_components/context";
import { connectionItems } from "../_components/sections";
import { SettingsDirectory } from "../_components/settings-directory";

export const metadata = { title: "Connections" };

export default async function ConnectionsPage() {
  const { app, access, tenantHost } = await requireSettingsContext();
  if (!access) return null;
  const items = connectionItems(app, access.role, tenantHost, Boolean((await auth()).actor), app === "estio" && isGhlIntegrationEnabled());
  return <SettingsDirectory title="Connections" lead={access.locationName} items={items} />;
}
