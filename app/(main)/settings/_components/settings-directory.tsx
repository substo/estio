"use client";

import { PlugZap } from "lucide-react";
import { FormPage, ListRow } from "@/components/form/content";
import { SettingsBreadcrumb, useSettingsHref } from "./settings-breadcrumb";
import { settingsIcons } from "./settings-icons";
import type { DirectoryItem } from "./sections";

export function SettingsDirectory({ title, lead, items }: { title: string; lead: string; items: DirectoryItem[] }) {
  const href = useSettingsHref();
  const groups = new Map<string, DirectoryItem[]>();
  for (const item of items) {
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group)!.push(item);
  }
  return <FormPage width="page">
    <SettingsBreadcrumb title={title}>
      <header className="fm-page-head">
        <h1 className="fm-title fm-title--compact">{title}</h1>
        <p className="fm-meta min-w-0 [overflow-wrap:anywhere]">{lead}</p>
      </header>
    </SettingsBreadcrumb>
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-2 xl:gap-x-10">
      {Array.from(groups, ([group, entries]) => <section key={group} aria-label={group} className="min-w-0">
        <h2 className="fm-eyebrow">{group}</h2>
        <div className="fm-list">
          {entries.map(item => {
            const Icon = settingsIcons[item.href] ?? PlugZap;
            return <ListRow key={item.href} symbol={<Icon />} href={href(item.href)} title={item.label} sub={item.description} />;
          })}
        </div>
      </section>)}
    </div>
    {!items.length && <p className="fm-meta">No connections are available for this account.</p>}
  </FormPage>;
}
