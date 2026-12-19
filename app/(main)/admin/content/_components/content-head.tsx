import type { ReactNode } from "react";
import { WebsiteSettingsLink } from "@/components/website/website-settings-link";
import { Crumbs } from "@/components/form/content";

/**
 * The head of a content page: optional breadcrumb, a compact title, one line of help and the page actions.
 * Shared by every page under `admin/content` so they read the same.
 */
export function ContentHead({ title, lead, crumbs, actions }: {
  title: string;
  lead?: ReactNode;
  crumbs?: readonly { label: ReactNode; href?: string }[];
  actions?: ReactNode;
}) {
  return <>
    {crumbs && crumbs.length > 0 ? <Crumbs items={crumbs} /> : null}
    <header className="fm-page-head">
      <div style={{ display: "grid", gap: "0.25rem", minWidth: 0 }}>
        <h1 className="fm-title fm-title--compact">{title}</h1>
        {lead ? <p className="fm-meta">{lead}</p> : null}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        {actions}
        <WebsiteSettingsLink />
      </div>
    </header>
  </>;
}
