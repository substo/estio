import type { StudioTrail } from "@/app/(main)/studio/_components/studio-page-header";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { AI_TYPES, WEBSITE_TABS } from "./settings-tabs";

// Only link ancestors that have their own page. Route groups and ID folders
// without pages must not turn into dead links or raw IDs in the header.
const parents = new Map([
  ["/settings/ai", "AI"],
  ["/settings/website", "Website"],
  ["/settings/connections", "Connections"],
  ["/settings/connections/whatsapp", "WhatsApp"],
  ["/settings/general", "General"],
  ["/settings/prospecting", "Prospecting"],
  [DEVICE_ROUTES.overview, "Devices"],
]);

export function settingsTrail(pathname: string, title: string, items?: StudioTrail): StudioTrail {
  const root = { label: "Settings", href: "/settings" };
  const path = pathname.split(/[?#]/)[0].replace(/\/$/, "");
  const supplied = items?.filter(item => item.href !== root.href) ?? [];
  // A personal account without a Location cannot open the Connections directory.
  if (!path || (path === "/settings/connections/social" && !supplied.length)) {
    return [root, ...(supplied.length ? supplied : [{ label: title }])];
  }
  const trail: StudioTrail[number][] = [root];
  let href = root.href;
  for (const segment of path.split("/").slice(2, -1)) {
    href += "/" + segment;
    const label = parents.get(href);
    const custom = supplied.find(item => item.href?.split(/[?#]/)[0] === href);
    if (label) trail.push({ href, label });
    else if (custom) trail.push(custom);
  }
  // An editor on the same URL (for example a profile draft) can link back to its saved view.
  const saved = supplied.find(item => item.href === path);
  if (saved) trail.push(saved);
  const tab = [...AI_TYPES.slice(1), ...WEBSITE_TABS.slice(1)].find(item => item.href === path);
  const current = supplied.at(-1);
  trail.push({ label: tab?.label ?? (current && !current.href ? current.label : title) });
  return trail;
}
