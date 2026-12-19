"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const sections = [
  { href: "/settings/website", label: "General" },
  { href: "/settings/website/domains", label: "Domains" },
  { href: "/settings/website/redirects", label: "Redirects" },
] as const;

export function WebsiteSettingsNav() {
  const pathname = usePathname();
  return <nav aria-label="Website settings sections" className="fm-tabs flex-wrap">
    {sections.map(({ href, label }) => <Link key={href} href={href} className="fm-tab"
      aria-current={pathname === href ? "page" : undefined}>{label}</Link>)}
  </nav>;
}
