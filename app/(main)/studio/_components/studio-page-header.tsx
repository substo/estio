import type { ReactNode } from "react";
import { Crumbs } from "@/components/form/content";

export type StudioTrail = readonly { label: ReactNode; href?: string }[];

/** Root is current on Overview. A deep link always has a direct route home. */
export function StudioBreadcrumb({ items = [] }: { items?: StudioTrail }) {
  const trail = items.length ? [{ label: "Studio", href: "/studio" }, ...items] : [{ label: "Studio" }];
  return <div className="studio-breadcrumb"><Crumbs items={trail} /></div>;
}

export function StudioPageHeader({ items, children }: { items?: StudioTrail; children: ReactNode }) {
  return <header className="studio-page-head">
    <StudioBreadcrumb items={items} />
    {children}
  </header>;
}
