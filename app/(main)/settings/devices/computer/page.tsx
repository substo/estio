import { notFound } from "next/navigation";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { getPlatformProfile } from "@/lib/platform/profile";
import { getStudioDevices } from "@/lib/studio/devices";
import { companionAllows } from "@/lib/studio/trends/devices/companion";
import { requireSettingsContext } from "../../_components/context";
import { DevicePage } from "../device-page";
import { CompanionSettings } from "./companion-settings";
import { TrendsDeviceSettings } from "./trends-device-settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Computer" };

export default async function ComputerPage({ searchParams }: {
  searchParams: Promise<{ code?: string | string[]; trends?: string | string[] }>;
}) {
  const { app, locationId, access, tenantHost } = await requireSettingsContext();
  if (tenantHost) notFound();
  if (!locationId || !access) return null;

  const { code: rawCode, trends } = await searchParams;
  const { tenant: tenantWord } = crmVocabulary(app);
  const code = typeof rawCode === "string" && /^[A-Za-z0-9-]{4,16}$/.test(rawCode) ? rawCode : null;

  const [devices, profile] = await Promise.all([getStudioDevices(locationId), getPlatformProfile()]);
  if (!devices) notFound();
  const macs = devices.devices.filter(device => devices.ownedDeviceIds.includes(device.id)).map(device => ({
    id: device.id, name: device.name, online: device.online && !device.paused,
    shareSupported: companionAllows(device.capabilities, "local_browser_share"),
  }));
  return <DevicePage current="computer" tenantHost={tenantHost}>
    <TrendsDeviceSettings key={JSON.stringify([app, locationId, access.userId])} locationId={locationId} tenantWord={tenantWord}
      macs={macs} initiallyOpen={trends === "1" && !code} />
    <CompanionSettings devices={devices.devices} canManage={devices.canManage && profile?.brand === app}
      origin={profile?.origin ?? (app === "estio" ? "https://estio.co" : "https://substo.com")}
      businessName={access.locationName} code={code} />
  </DevicePage>;
}
