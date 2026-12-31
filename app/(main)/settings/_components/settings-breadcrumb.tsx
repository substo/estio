"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Crumbs } from "@/components/form/content";
import type { StudioTrail } from "@/app/(main)/studio/_components/studio-page-header";
import { AI_TYPES, WEBSITE_TABS } from "./settings-tabs";

export const SettingsPath = createContext("");

export function SettingsBreadcrumb({ title, items, children }: { title: string; items?: StudioTrail; children?: ReactNode }) {
  const pathname = useContext(SettingsPath);
  if (title === "Settings") return <>{children}</>;
  const tab = [...AI_TYPES.slice(1), ...WEBSITE_TABS.slice(1)].find(item => item.href === pathname);
  const trail: StudioTrail = items?.length ? items : tab
    ? [{ label: title, href: pathname.slice(0, pathname.lastIndexOf("/")) }, { label: tab.label }]
    : [{ label: title }];
  const path = trail[0]?.href === "/settings" ? trail : [
    { label: "Settings", href: "/settings" }, ...trail,
  ];
  const breadcrumb = <div className="studio-breadcrumb">
    <Crumbs items={path} />
  </div>;
  return children ? <div className="studio-page-head">{breadcrumb}{children}</div> : breadcrumb;
}
