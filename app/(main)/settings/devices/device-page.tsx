import Link from "next/link";
import type { ReactNode } from "react";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { SettingsPage } from "../_components/settings-ui";

const titles = { overview: "Devices", mobile: "Mobile", computer: "Computer" } as const;

export function DevicePage({ current, tenantHost, children }: {
  current: keyof typeof titles;
  tenantHost: boolean;
  children: ReactNode;
}) {
  return <SettingsPage title={titles[current]}>
    <nav aria-label="Device type" className="fm-tabs">
      {(["overview", "mobile", "computer"] as const).map(key => tenantHost && key === "computer" ? null :
        <Link key={key} href={DEVICE_ROUTES[key]} className="fm-tab" aria-current={current === key ? "page" : undefined}>
          {titles[key]}
        </Link>)}
    </nav>
    {children}
  </SettingsPage>;
}
