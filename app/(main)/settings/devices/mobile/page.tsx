import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { requireSettingsContext } from "../../_components/context";
import { DevicePage } from "../device-page";
import { MobileDevices } from "./mobile-devices";

export const metadata = { title: "Mobile" };

export default async function MobilePage() {
  const { app, access, tenantHost, locationId } = await requireSettingsContext();
  if (!locationId || !access) return null;
  const canManage = access.role === "ADMIN" && !(await auth()).actor;
  if (tenantHost && (app !== "estio" || !canManage)) notFound();

  return <DevicePage current="mobile" tenantHost={tenantHost}>
    {canManage
      ? <MobileDevices key={JSON.stringify([app, locationId, access.userId])} substo={app === "substo"} tenantHost={tenantHost} />
      : <p className="fm-set-card text-form-muted">A {app === "substo" ? "Brand" : "Location"} admin can manage mobile devices from their own account.</p>}
  </DevicePage>;
}
