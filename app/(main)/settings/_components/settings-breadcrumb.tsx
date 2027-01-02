"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Crumbs } from "@/components/form/content";
import type { StudioTrail } from "@/app/(main)/studio/_components/studio-page-header";
import { settingsTrail } from "./settings-trail";

export const SettingsPath = createContext("");

export function SettingsBreadcrumb({ title, items, children }: { title: string; items?: StudioTrail; children?: ReactNode }) {
  const pathname = useContext(SettingsPath);
  if (title === "Settings") return <>{children}</>;
  const path = settingsTrail(pathname, title, items);
  const breadcrumb = <div className="studio-breadcrumb">
    <Crumbs items={path} />
  </div>;
  return children ? <div className="studio-page-head">{breadcrumb}{children}</div> : breadcrumb;
}
