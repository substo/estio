import { auth } from "@clerk/nextjs/server";
import { isGhlIntegrationEnabled } from "@/lib/ghl/integration-gate";
import { requireSettingsContext } from "../_components/context";
import { connectionItems } from "../_components/sections";
import { savedProviders } from "./key-status";
import { SettingsDirectory } from "../_components/settings-directory";

export const metadata = { title: "Connections" };

export default async function ConnectionsPage() {
  const { app, access, tenantHost } = await requireSettingsContext();
  if (!access) return null;
  const items = connectionItems(app, access.role, tenantHost, Boolean((await auth()).actor), app === "estio" && isGhlIntegrationEnabled());
  const saved = await savedProviders(access.locationId, items.flatMap(item => item.provider ? [item.provider] : [])).catch(() => null);
  const rows = items.map(item => item.provider ? {
    ...item, status: !saved ? "Status unavailable" : saved.has(item.provider) ? "Key saved" : "No key",
  } : item);
  return <SettingsDirectory title="Connections" lead={access.locationName} items={rows} />;
}
