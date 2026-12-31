import { settingsIcons } from "@/app/(main)/settings/_components/settings-icons"
import {
  ArrowLeft,
  BookOpenText,
  Clapperboard,
  Compass,
  LayoutDashboard,
  Library,
  ListChecks,
  Settings,
  Sparkles,
} from "lucide-react"
import { automationHref, studioSchedulesHref } from "@/lib/studio/automation-policy";
import type { ProductKey, ProductTarget } from "@/components/product-switcher"
import type { AdminNavGroup } from "@/app/(main)/admin/_components/admin-navigation"
import { openEstioStudioLocation } from "@/app/(main)/studio/actions"
import type { SettingsSection } from "@/app/(main)/settings/_components/sections"
import type { ShellApp } from "./types"

export type ProductShellConfig = {
  /** Where the logo and mobile title lead within the current product. */
  homeHref: string
  targets: Record<ProductKey, ProductTarget>
  /** Undefined selects the CRM menu (realm-filtered by AdminNavigationGroups). */
  navGroups: AdminNavGroup[] | undefined
}

/** Sidebar menu for Studio, in the same groups and style as the CRM menu. */
export function studioNavGroups(studioLocationId: string | null): AdminNavGroup[] {
  const base = studioLocationId ? `/studio` : null
  const groups: AdminNavGroup[] = []
  if (base) {
    groups.push({
      items: [
        { href: base, label: "Overview", icon: LayoutDashboard, activePath: (pathname) => pathname === base },
        { href: `${base}/brand-profile`, label: "Brand profile", icon: Sparkles, activePath: (pathname) => pathname.startsWith(`${base}/brand-profile`) || pathname.startsWith(`${base}/onboarding`) },
        { href: `${base}/library`, label: "Library", icon: Library, activePath: (pathname) => pathname.startsWith(`${base}/library`) || pathname.startsWith(`${base}/records`) },
        { href: `${base}/content`, label: "Content", icon: Clapperboard, activePath: (pathname) => pathname.startsWith(`${base}/content`) },
        { href: `${base}/knowledge`, label: "Knowledge", icon: BookOpenText, activePath: (pathname) => pathname.startsWith(`${base}/knowledge`) },
        { href: `${base}/youtube`, label: "Discovery", icon: Compass, activePath: (pathname) => pathname.startsWith(`${base}/youtube`) },
        { href: `${base}/jobs`, label: "Jobs", icon: ListChecks, activePath: (pathname) => pathname.startsWith(`${base}/jobs`) },
      ],
    })
  }
  return groups
}

export const lastProductKey = "estio.settings.from"

export function settingsNavGroup(sections: SettingsSection[]): AdminNavGroup {
  const entries = [{ href: "/settings", label: "Overview", group: "" }, ...sections]
  return {
    label: "Settings",
    disclosure: { icon: Settings, bottom: true },
    items: entries.map(({ href, label, group }, index) => ({
      groupLabel: group && group !== entries[index - 1]?.group ? group : undefined,
      href,
      label,
      icon: settingsIcons[href] ?? Settings,
      // Keep unsaved reply setup in its original tab, just like the editor's AI settings link.
      openInNewTabFrom: href === "/settings/ai" ? "/settings/conversations" : undefined,
      activePath: pathname => pathname === href || (href !== "/settings" && pathname.startsWith(`${href}/`))
        || (href === "/settings/connections" && (pathname === "/account/connections"
          || (pathname === "/settings/ai/connections" && !sections.some(item => item.href === "/settings/ai"))))
        || (href === automationHref && (pathname === studioSchedulesHref || pathname.startsWith(`${studioSchedulesHref}/`))),
    })),
  }
}

/** Expand the same entries into permanent groups while browsing Settings. */
export function settingsSidebar(menu: AdminNavGroup, previous: ProductKey): AdminNavGroup[] {
  const groups: AdminNavGroup[] = [
    { items: [{ label: "Back to app", href: previous === "studio" ? "/studio" : "/admin", icon: ArrowLeft, activePath: () => false }] },
    { label: "Settings", items: [] },
  ]
  for (const item of menu.items) {
    if (item.groupLabel) groups.push({ label: item.groupLabel, items: [] })
    groups[groups.length - 1].items.push(item)
  }
  return groups
}

/**
 * Per-product configuration of the one shell. Both products open the other for the
 * tenant shown in the header; the server re-checks access before switching.
 */
export function productShellConfig(
  app: ShellApp,
  product: ProductKey,
  { locationId, studioLocationId }: { locationId: string | null; studioLocationId: string | null }
): ProductShellConfig {
  if (product === "crm") {
    return {
      homeHref: app === "substo" ? "/admin" : "/",
      navGroups: undefined,
      targets: {
        crm: { href: "/admin" },
        studio: !locationId ? { href: "/studio", document: true }
          : app === "substo" ? { formAction: "/api/studio/product-switch", fields: { product: "studio", brandId: locationId } }
          : { action: openEstioStudioLocation, fields: { locationId } },
      },
    }
  }
  return {
    homeHref: studioLocationId ? "/studio" : "/studio/select?choose=1",
    navGroups: studioNavGroups(studioLocationId),
    targets: {
      crm: locationId ? { formAction: "/api/studio/tenant-switch", fields: { product: "crm", locationId } } : { href: "/admin", document: true },
      studio: { href: "/studio" },
    },
  }
}
