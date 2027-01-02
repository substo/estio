import { auth } from "@clerk/nextjs/server";
import { Monitor, Smartphone } from "lucide-react";
import { notFound } from "next/navigation";
import { ListRow } from "@/components/form/content";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { requireSettingsContext } from "../_components/context";
import { DevicePage } from "./device-page";

export const metadata = { title: "Devices" };

export default async function DevicesPage() {
  const { app, access, tenantHost } = await requireSettingsContext();
  if (!access) return null;
  if (tenantHost && (app !== "estio" || access.role !== "ADMIN" || (await auth()).actor)) notFound();

  return <DevicePage current="overview" tenantHost={tenantHost}>
    <div className="fm-list">
      <ListRow href={DEVICE_ROUTES.mobile} symbol={<Smartphone />} title="Mobile"
        sub={app === "substo" ? "Paired iPhones, SMS approval and network routing." : "Paired phones, SMS and network routing."} />
      {!tenantHost && <ListRow href={DEVICE_ROUTES.computer} symbol={<Monitor />} title="Computer"
        sub="Mac companion, local processing and Trends permissions." />}
    </div>
  </DevicePage>;
}
