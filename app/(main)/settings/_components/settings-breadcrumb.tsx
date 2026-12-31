"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Crumbs } from "@/components/form/content";
import type { StudioTrail } from "@/app/(main)/studio/_components/studio-page-header";
import { AI_TYPES, WEBSITE_TABS } from "./settings-tabs";

export const StudioSettings = createContext(false);
export const SettingsPath = createContext("");

export function useSettingsHref() {
  const from = useContext(StudioSettings) ? "studio" : "crm";
  return (href: string) => {
    const [path, fragment] = href.split("#", 2);
    const [base, query] = path.split("?", 2);
    const params = new URLSearchParams(query);
    params.set("from", from);
    return `${base}?${params}${fragment ? "#" + fragment : ""}`;
  };
}

/** The product is only the way back. Every settings page has the same hierarchy. */
export function SettingsBreadcrumb({ title, items, children }: { title: string; items?: StudioTrail; children?: ReactNode }) {
  const studio = useContext(StudioSettings);
  const pathname = useContext(SettingsPath);
  const href = useSettingsHref();
  const home = studio ? { label: "Studio", href: "/studio" } : { label: "CRM", href: "/admin" };
  const tab = [...AI_TYPES.slice(1), ...WEBSITE_TABS.slice(1)].find(item => item.href === pathname);
  const trail: StudioTrail = items?.length ? items : tab
    ? [{ label: title, href: pathname.slice(0, pathname.lastIndexOf("/")) }, { label: tab.label }]
    : [{ label: title }];
  const path = title === "Settings" || trail[0]?.href === "/settings" ? trail : [
    { label: "Settings", href: "/settings" }, ...trail,
  ];
  const breadcrumb = <div className="studio-breadcrumb">
    <Crumbs items={[home, ...path.map(item => item.href ? { ...item, href: href(item.href) } : item)]} />
  </div>;
  return children ? <div className="studio-page-head">{breadcrumb}{children}</div> : breadcrumb;
}
