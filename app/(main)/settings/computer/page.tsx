import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPlatformProfile } from "@/lib/platform/profile";
import { getStudioDevices } from "@/lib/studio/devices";
import { requireSettingsContext } from "../_components/context";
import { SettingsPage } from "../_components/settings-ui";
import { CompanionSettings } from "./companion-settings";
import { MobileDevices } from "./mobile-devices";

export const dynamic = "force-dynamic";
export const metadata = { title: "Devices" };

export default async function DevicesPage({ searchParams }: {
  searchParams: Promise<{ code?: string | string[]; type?: string | string[]; from?: string | string[] }>;
}) {
  const { app, locationId, access, tenantHost } = await requireSettingsContext();
  if (tenantHost) notFound();
  if (!locationId || !access) return null;

  const { code: rawCode, type, from } = await searchParams;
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
    content = <CompanionSettings {...devices} origin={profile?.origin ?? "https://substo.com"} businessName={access.locationName} code={code} computersHref={computersHref} />;
  }

  return (
    <SettingsPage title="Devices" lead="Your Mac and phones that run work for this Location. Each device shows its state once, with one action to change it.">
      <nav aria-label="Device type" className="fm-tabs">
        <Link href={computersHref} className="fm-tab" aria-current={mobile ? undefined : "page"}>Computers</Link>
        <Link href={mobileHref} className="fm-tab" aria-current={mobile ? "page" : undefined}>Mobile</Link>
      </nav>
      {content}
    </SettingsPage>
  );
}
