import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { getPlatformProfile } from "@/lib/platform/profile";
import { getStudioDevices } from "@/lib/studio/devices";
import { companionAllows } from "@/lib/studio/trends/devices/companion";
import { requireSettingsContext } from "../_components/context";
import { SettingsPage } from "../_components/settings-ui";
import { CompanionSettings } from "./companion-settings";
import { MobileDevices } from "./mobile-devices";
import { TrendsDeviceSettings } from "./trends-device-settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Devices" };

export default async function DevicesPage({ searchParams }: {
  searchParams: Promise<{ code?: string | string[]; type?: string | string[]; from?: string | string[]; trends?: string | string[] }>;
}) {
  const { app, locationId, access, tenantHost } = await requireSettingsContext();
  if (tenantHost) notFound();
  if (!locationId || !access) return null;

  const { code: rawCode, type, from, trends } = await searchParams;
  const { tenantTitle, tenant: tenantWord } = crmVocabulary(app);
  const code = typeof rawCode === "string" && /^[A-Za-z0-9-]{4,16}$/.test(rawCode) ? rawCode : null;
  const mobile = type === "mobile" && !code;
  const originQuery = from === "crm" || from === "studio" ? `from=${from}` : "";
  const computersHref = "/settings/computer" + (originQuery ? `?${originQuery}` : "");
  const mobileHref = "/settings/computer?type=mobile" + (originQuery ? `&${originQuery}` : "");

  let content;
  if (mobile) {
    content = <MobileDevices app={app} role={access.role} impersonating={app === "estio" && Boolean((await auth()).actor)} />;
  } else {
    const [devices, profile] = await Promise.all([getStudioDevices(locationId), getPlatformProfile()]);
    if (!devices) notFound();
    const macs = devices.devices.filter(device => devices.ownedDeviceIds.includes(device.id)).map(device => ({
      id: device.id, name: device.name, online: device.online && !device.paused,
      shareSupported: companionAllows(device.capabilities, "local_browser_share"),
    }));
    content = <>
      <TrendsDeviceSettings key={JSON.stringify([app, locationId, access.userId])} locationId={locationId} tenantWord={tenantWord}
        macs={macs} initiallyOpen={trends === "1" && !code} />
      <CompanionSettings devices={devices.devices} canManage={devices.canManage && profile?.brand === app} origin={profile?.origin ?? (app === "estio" ? "https://estio.co" : "https://substo.com")}
        businessName={access.locationName} code={code} computersHref={computersHref} />
    </>;
  }

  return (
    <SettingsPage title="Devices" lead={`Manage the computers and phones that run work for this ${tenantTitle}.`}>
      <nav aria-label="Device type" className="fm-tabs">
        <Link href={computersHref} className="fm-tab" aria-current={mobile ? undefined : "page"}>Computers</Link>
        <Link href={mobileHref} className="fm-tab" aria-current={mobile ? "page" : undefined}>Mobile</Link>
      </nav>
      {content}
    </SettingsPage>
  );
}
