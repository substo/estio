import { CONNECTIONS, CONNECTION_IDS } from "@/lib/studio/ai/connections";
import { getConnections } from "@/lib/studio/ai/connections-store";
import { requireSettingsContext } from "../../_components/context";
import { TenantProviderKeys } from "./tenant-provider-keys";
import { AiPage } from "../_components/ai-page";
import { ConnectionCard } from "../_components/connection-card";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI providers" };

export default async function AiConnectionsPage() {
  const { locationId, tenantHost } = await requireSettingsContext();
  if (!locationId) return null;
  if (tenantHost) return <TenantProviderKeys locationId={locationId} />;
  const view = await getConnections(locationId);
  const connected = view.states.filter(s => s.hint).length;
  return <AiPage lead={<>Add each API key once. Choose which tasks and models can use it. {connected} of {CONNECTION_IDS.length} connected.</>}>
    <ul className="space-y-3">{view.states.map(s => <ConnectionCard key={s.id} locationId={locationId} platform={CONNECTIONS[s.id]} hint={s.hint} prefs={s.prefs} canManage={view.canManage} />)}</ul>
  </AiPage>;
}
