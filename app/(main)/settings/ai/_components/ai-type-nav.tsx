"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { AI_TYPES } from "../../_components/settings-tabs";

export function AiTypeNav() {
  const pathname = usePathname();
  return <nav aria-label="AI settings by type" className="fm-tabs">
    {AI_TYPES.map(t => <Link key={t.href} href={t.href} aria-current={pathname === t.href ? "page" : undefined} title={t.hint} className="fm-tab">{t.label}</Link>)}
  </nav>;
}
