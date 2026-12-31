import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { providerForSlug, providerPages, tenantProvider } from "@/lib/settings/connection-pages";
import { CONNECTIONS } from "@/lib/studio/ai/connections";
import { getConnections } from "@/lib/studio/ai/connections-store";
import { requireSettingsContext } from "../../_components/context";
import { SettingsPage } from "../../_components/settings-ui";
import { ConnectionCard } from "./connection-card";
import { TenantProviderKey } from "./tenant-provider-key";

type Props = { params: Promise<{ provider: string }> };

export async function generateMetadata({ params }: Props) {
  const id = providerForSlug((await params).provider);
  return { title: id ? providerPages[id].label : "Connections" };
}

export default async function ProviderPage({ params }: Props) {
  const id = providerForSlug((await params).provider);
  if (!id) notFound();
  const { locationId, app, access, tenantHost } = await requireSettingsContext();
  if (!locationId || !access) return null;
  const { label } = providerPages[id];
  const crumbs = [{ label: "Connections", href: "/settings/connections" }, { label }];
  const lead = `The API key is shared with this ${app === "estio" ? "Location" : "Brand"}.`;
  if (tenantHost) {
    if (app !== "estio" || !tenantProvider(id)) notFound();
    return <SettingsPage title={label} lead={lead} crumbs={crumbs}>
      <TenantProviderKey key={locationId + id} locationId={locationId} id={id} />
    </SettingsPage>;
  }
  const [view, identity] = await Promise.all([getConnections(locationId), auth()]);
  const state = view.states.find(item => item.id === id);
  if (!state) notFound();
  return <SettingsPage title={label} lead={lead} crumbs={crumbs}>
    <ConnectionCard key={JSON.stringify([locationId, access.userId, id])} locationId={locationId}
      platform={CONNECTIONS[id]} hint={state.hint} prefs={state.prefs} canManage={view.canManage && !identity.actor} />
  </SettingsPage>;
}
