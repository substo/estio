"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { WEBSITE_TABS } from "../_components/settings-tabs";
import { useSettingsHref } from "../_components/settings-breadcrumb";

export function WebsiteSettingsNav() {
  const settingsHref = useSettingsHref();
  const pathname = usePathname();
  return <nav aria-label="Website settings sections" className="fm-tabs flex-wrap">
    {WEBSITE_TABS.map(({ href, label }) => <Link key={href} href={settingsHref(href)} className="fm-tab"
      aria-current={pathname === href ? "page" : undefined}>{label}</Link>)}
  </nav>;
}
