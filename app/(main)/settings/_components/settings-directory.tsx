import { KeyRound, PlugZap } from "lucide-react";
import { FormPage, ListRow } from "@/components/form/content";
import { SettingsBreadcrumb } from "./settings-breadcrumb";
import { settingsIcons } from "./settings-icons";
import type { DirectoryItem } from "./sections";

export function SettingsDirectory({ title, lead, items }: { title: string; lead: string; items: DirectoryItem[] }) {
  const connections = title === "Connections";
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
    <div className={connections ? "grid min-w-0 gap-6" : "grid min-w-0 items-start gap-6 xl:grid-cols-2 xl:gap-x-10"}>
      {Array.from(groups, ([group, entries]) => <section key={group} id={entries[0]?.provider ? "api-keys" : undefined} aria-label={group} className="min-w-0 scroll-mt-20">
        <h2 className="fm-eyebrow">{group}</h2>
        <div className={connections ? "fm-list min-[1150px]:grid-cols-2 min-[1150px]:gap-x-10" : "fm-list"}>
          {entries.map(item => {
            const Icon = item.provider ? KeyRound : settingsIcons[item.href] ?? PlugZap;
            return <ListRow key={item.href} symbol={<Icon />} href={item.href} title={item.label} sub={item.description} time={item.status} />;
          })}
        </div>
      </section>)}
    </div>
    {!items.length && <p className="fm-meta">No connections are available for this account.</p>}
  </FormPage>;
}
