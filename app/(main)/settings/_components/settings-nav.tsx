"use client";
import "@/app/(main)/studio/_components/studio-pages.css";
import { SettingsPath, StudioSettings } from "./settings-breadcrumb";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell/app-shell";
import type { AppShellData } from "@/components/app-shell/types";
import type { ReactNode } from "react";
import type { SettingsSection } from "./sections";

type Product = "crm" | "studio";
const STORAGE_KEY = "estio.settings.from";
const fromPath = (path: string | null): Product | null => !path ? null : /^\/admin(\/|$)/.test(path) ? "crm" : /^\/studio(\/|$)/.test(path) ? "studio" : null;

/** Which product the person came from: ?from=, then a same-origin product link, then this tab’s previous choice. */
function useOrigin(fallback: Product): Product {
  const params = useSearchParams();
  const query = params.get("from");
  const [product, setProduct] = useState<Product | null>(null);
  useEffect(() => {
    // A client transition can drop the query while the document still has an older referrer.
    if (product && query !== "crm" && query !== "studio") return;
    let referrer: Product | null = null;
    try { const url = document.referrer ? new URL(document.referrer) : null; referrer = url && url.origin === window.location.origin ? fromPath(url.pathname) : null; } catch { referrer = null; }
    const stored = (() => { try { return sessionStorage.getItem(STORAGE_KEY); } catch { return null; } })();
    const next = query === "crm" || query === "studio" ? query
      : referrer ?? (stored === "crm" || stored === "studio" ? stored : fallback);
    setProduct(next);
    try { sessionStorage.setItem(STORAGE_KEY, next); } catch { /* private mode */ }
  }, [query, fallback, product]);
  return query === "crm" || query === "studio" ? query : product ?? fallback;
}

export function SettingsShell({ shell, sections, tenantHost, children }: {
  shell: AppShellData;
  sections: SettingsSection[];
  tenantHost: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const origin = useOrigin(shell.app === "substo" ? "studio" : "crm");
  const product = tenantHost ? "crm" : origin;
  return <AppShell product={product} {...shell} settingsSections={sections}>
    <StudioSettings.Provider value={product === "studio"}>
      <SettingsPath.Provider value={pathname}>
        <div className="studio-pages">{children}</div>
      </SettingsPath.Provider>
    </StudioSettings.Provider>
  </AppShell>;
}
