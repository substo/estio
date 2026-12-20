"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Crumbs } from "@/components/form/content";
import { StudioBreadcrumb, type StudioTrail } from "@/app/(main)/studio/_components/studio-page-header";

export const StudioSettings = createContext(false);

/** Use the product already resolved for the shell, including CRM-only tenant hosts. */
export function SettingsBreadcrumb({ title, items, children }: { title: string; items?: StudioTrail; children?: ReactNode }) {
  if (!useContext(StudioSettings)) return <>{items?.length ? <Crumbs items={items} /> : null}{children}</>;
  const trail = items?.length ? items : [{ label: title }];
  const path = title === "Settings" || trail[0]?.href === "/settings" ? trail : [
    { label: "Settings", href: "/settings?from=studio" }, ...trail,
  ];
  const breadcrumb = <StudioBreadcrumb items={path} />;
  return children ? <div className="studio-page-head">{breadcrumb}{children}</div> : breadcrumb;
}
