import { SettingsBreadcrumb } from "./_components/settings-breadcrumb";
import { auth } from "@clerk/nextjs/server";
import { FormPage, ListRow } from "@/components/form/content";
import { requireSettingsContext } from "./_components/context";
import { visibleSettingsSections, type SettingsSection } from "./_components/sections";

export const metadata = { title: "Settings" };

/** The index groups the same sections the shell menu lists. A section the realm hides never appears here. */
const GROUPS: { label: string; hrefs: string[] }[] = [
  { label: "You", hrefs: ["/account/connections", "/settings/notifications"] },
  { label: "Brand", hrefs: ["/settings/general", "/settings/team", "/settings/integrations"] },
  { label: "AI, voices and devices", hrefs: ["/settings/ai", "/settings/voices", "/settings/computer"] },
  { label: "Studio", hrefs: ["/settings/knowledge"] },
  { label: "Estio CRM features", hrefs: ["/settings/conversations", "/settings/contacts", "/settings/live-assist", "/settings/property-media", "/settings/prospecting"] },
  { label: "Data and storage", hrefs: ["/settings/media", "/settings/location-data"] },
];

export default async function SettingsIndexPage() {
  const { app, access, tenantHost } = await requireSettingsContext();
  if (!access) return null;
  const sections = visibleSettingsSections(app, access.role, tenantHost, Boolean((await auth()).actor));
  const byHref = new Map(sections.map(section => [section.href, section]));
  const groups = GROUPS
    .map(group => ({ label: group.label, items: group.hrefs.map(href => byHref.get(href)).filter((section): section is SettingsSection => Boolean(section)) }))
    .filter(group => group.items.length > 0);
  const grouped = new Set(groups.flatMap(group => group.items.map(item => item.href)));
  const other = sections.filter(section => !grouped.has(section.href));
  if (other.length > 0) groups.push({ label: "More", items: other });

  return <FormPage width="form">
    <SettingsBreadcrumb title="Settings">
      <header className="fm-page-head">
        <div style={{ display: "grid", gap: "0.25rem" }}>
          <h1 className="fm-title fm-title--compact">Settings</h1>
          <p className="fm-meta">Settings for {access.locationName}.</p>
        </div>
      </header>
    </SettingsBreadcrumb>
    {groups.map(group => <section key={group.label} aria-label={group.label} style={{ display: "grid", gap: "0.5rem" }}>
      <h2 className="fm-eyebrow">{group.label}</h2>
      <div className="fm-list">
        {group.items.map(section => <ListRow key={section.href} href={section.href} title={section.label} sub={section.description} />)}
      </div>
    </section>)}
  </FormPage>;
}
