"use client";
import "@/app/(main)/studio/_components/studio-pages.css";
import { SettingsPath } from "./settings-breadcrumb";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell/app-shell";
import type { AppShellData } from "@/components/app-shell/types";
import type { ReactNode } from "react";
import type { SettingsSection } from "./sections";
import { lastProductKey } from "@/components/app-shell/product-config";

export function SettingsShell({ shell, sections, tenantHost, children }: {
  shell: AppShellData;
  sections: SettingsSection[];
  tenantHost: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  // The return link is the only navigation choice carried over from the previous product.
  const [previous, setPrevious] = useState<"crm" | "studio">(shell.app === "substo" ? "studio" : "crm");
  useEffect(() => {
    try {
      const last = sessionStorage.getItem(lastProductKey);
      if (last === "studio" || last === "crm") setPrevious(last);
    } catch { /* Private browsing can disable storage. */ }
  }, []);
  return <AppShell product={tenantHost ? "crm" : previous} {...shell} settingsSections={sections}>
    <SettingsPath.Provider value={pathname}>
      <div className="studio-pages">{children}</div>
    </SettingsPath.Provider>
  </AppShell>;
}
