"use client"

import { useCrmRealm } from "./crm-realm"
import { isSubstoCrmPage } from "@/lib/auth/substo-crm-policy"
import { Fragment, useId, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import type { LucideIcon } from "lucide-react"
import {
  BriefcaseBusiness,
  Building2,
  ChevronDown,
  House,
  LayoutDashboard,
  MessagesSquare,
  Newspaper,
  PanelsTopLeft,
  Radar,
  Radio,
  Palette,
  SquareMenu,
  UsersRound,
} from "lucide-react"
import clsx from "clsx"
import { SheetClose } from "@/components/ui/sheet"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"

export type AdminNavItem = {
  href: string
  label: string
  icon: LucideIcon
  activePath: (pathname: string) => boolean
  formTarget?: { action: string; fields: Record<string, string> }
  openInNewTabFrom?: string
  setupPending?: boolean
  groupLabel?: string
  substoAdminOnly?: boolean
}

export type AdminNavGroup = {
  label?: string
  items: AdminNavItem[]
  disclosure?: { icon: LucideIcon; bottom?: boolean; openWhenActive?: boolean }
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    items: [
      {
        href: "/admin",
        label: "Overview",
        icon: LayoutDashboard,
        activePath: (pathname) => pathname === "/admin",
      },
      {
        href: "/admin/conversations",
        label: "Conversations",
        icon: MessagesSquare,
        activePath: (pathname) => pathname.includes("/admin/conversations"),
      },
      {
        href: "/admin/live-assist",
        label: "Live Assist",
        icon: Radio,
        activePath: (pathname) => pathname.startsWith("/admin/live-assist"),
      },
    ],
  },
  {
    label: "CRM",
    items: [
      {
        href: "/admin/contacts",
        label: "Contacts",
        icon: UsersRound,
        activePath: (pathname) => pathname.includes("/admin/contacts"),
      },
      {
        href: "/admin/prospecting",
        label: "Prospects",
        icon: Radar,
        activePath: (pathname) => pathname.startsWith("/admin/prospecting"),
      },
      {
        href: "/admin/companies",
        label: "Companies",
        icon: Building2,
        activePath: (pathname) => pathname.includes("/admin/companies"),
      },
      {
        href: "/admin/projects",
        label: "Projects",
        icon: BriefcaseBusiness,
        activePath: (pathname) => pathname.includes("/admin/projects"),
      },
    ],
  },
  {
    label: "Listings",
    items: [
      {
        href: "/admin/properties",
        label: "Properties",
        icon: House,
        activePath: (pathname) => pathname.includes("/admin/properties"),
      },
    ],
  },
  {
    label: "Website",
    disclosure: { icon: PanelsTopLeft, openWhenActive: true },
    items: [
      {
        href: "/admin/content/home",
        label: "Homepage",
        icon: House,
        activePath: (pathname) => pathname === "/admin/content/home",
      },
      {
        href: "/admin/content/pages",
        label: "Pages",
        icon: PanelsTopLeft,
        activePath: (pathname) => pathname.startsWith("/admin/content/pages"),
      },
      {
        href: "/admin/content/posts",
        label: "Blog",
        icon: Newspaper,
        activePath: (pathname) => pathname.startsWith("/admin/content/posts"),
      },
      {
        href: "/admin/content/website/navigation",
        label: "Menus",
        icon: SquareMenu,
        activePath: (pathname) => pathname === "/admin/content/website/navigation",
        substoAdminOnly: true,
      },
      {
        href: "/admin/content/website/appearance",
        label: "Appearance",
        icon: Palette,
        activePath: (pathname) => pathname === "/admin/content/website/appearance",
        substoAdminOnly: true,
      },
    ],
  },
]

/** One navigation row in Form's rail style. `collapsed` shows the icon alone, with its label for assistive technology. */
function railClass(collapsed: boolean, variant: "desktop" | "mobile") {
  return clsx("fm-rail-item", collapsed && "fm-rail-item--icon", variant === "mobile" && "fm-rail-item--tall")
}

function AdminNavLink({ item, variant, collapsed = false }: { item: AdminNavItem; variant: "desktop" | "mobile"; collapsed?: boolean }) {
  const pathname = usePathname()
  const active = item.activePath(pathname)
  const newTab = item.openInNewTabFrom === pathname
  const Icon = item.icon
  const label = <span className={collapsed ? "fm-sr" : "fm-rail-label"}>{item.label}</span>

  if (item.setupPending) {
    return (
      <div
        role="link"
        aria-disabled="true"
        aria-label={`${item.label}: setup pending`}
        title={`${item.label}: setup pending on Substo`}
        className={railClass(collapsed, variant)}
      >
        <Icon aria-hidden="true" />
        {collapsed ? label : <span className="fm-rail-stack"><span className="fm-rail-label">{item.label}</span><span className="fm-rail-aside">Setup pending</span></span>}
      </div>
    )
  }

  if (item.formTarget) {
    return <form action={item.formTarget.action} method="post">
      {Object.entries(item.formTarget.fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <button type="submit" title={collapsed ? item.label : undefined} className={railClass(collapsed, variant)}>
        <Icon aria-hidden="true" />
        {label}
      </button>
    </form>
  }

  const link = (
    <Link
      href={item.href}
      target={newTab ? "_blank" : undefined}
      rel={newTab ? "noopener noreferrer" : undefined}
      prefetch
      aria-current={active ? "page" : undefined}
      className={railClass(collapsed, variant)}
    >
      <Icon aria-hidden="true" />
      {label}
      {newTab && <span className={collapsed ? "fm-sr" : "fm-rail-aside"}>New tab</span>}
    </Link>
  )

  if (variant === "mobile") return <SheetClose asChild>{link}</SheetClose>
  if (!collapsed) return link

  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  )
}

function NavDisclosure({ group, variant, compact }: {
  group: AdminNavGroup & { disclosure: NonNullable<AdminNavGroup["disclosure"]> }
  variant: "desktop" | "mobile"
  compact: boolean
}) {
  const pathname = usePathname()
  const active = group.items.some(item => item.activePath(pathname))
  const [openOverride, setOpenOverride] = useState<boolean | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const open = openOverride ?? (Boolean(group.disclosure.openWhenActive) && active)
  const bottom = group.disclosure.bottom && variant === "desktop"
  const Icon = group.disclosure.icon

  return (
    <div
      data-nav-disclosure={open ? "open" : "closed"}
      className={clsx("flex", bottom ? "flex-col-reverse" : "flex-col")}
      onKeyDown={event => {
        if (event.key !== "Escape" || !open) return
        event.stopPropagation()
        setOpenOverride(false)
        trigger.current?.focus()
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-expanded={open}
        aria-controls={id}
        title={compact ? group.label : undefined}
        className={railClass(compact, variant)}
        aria-current={active && !open ? "location" : undefined}
        onClick={() => setOpenOverride(!open)}
      >
        <Icon aria-hidden="true" />
        <span className={compact ? "fm-sr" : "fm-rail-label"}>{group.label}</span>
        {!compact && <ChevronDown aria-hidden="true" className="fm-rail-chevron" data-open={open} />}
      </button>
      <div
        id={id}
        hidden={!open}
        className={clsx("fm-rail-children", compact && "justify-items-center !pl-0", group.disclosure.bottom && "max-h-[45dvh] overflow-y-auto")}
      >
        {group.items.map(item => (
          <Fragment key={item.href}>
            {item.groupLabel && !compact && <p className="fm-rail-group">{item.groupLabel}</p>}
            <AdminNavLink item={item} variant={variant} collapsed={compact} />
          </Fragment>
        ))}
      </div>
    </div>
  )
}

export function AdminNavigationGroups({
  variant = "desktop",
  collapsed = false,
  groups = ADMIN_NAV_GROUPS,
  locationAdmin = true,
  label,
}: {
  /** Names this navigation landmark when a page has more than one. */
  label?: string
  variant?: "desktop" | "mobile"
  collapsed?: boolean
  /** Defaults to the CRM menu; Studio passes its own groups with the same look. */
  groups?: AdminNavGroup[]
  locationAdmin?: boolean
}) {
  const realm = useCrmRealm()
  const visibleGroups = groups === ADMIN_NAV_GROUPS
    ? groups.map((group) => ({
      ...group,
      items: group.items
        .filter(item => realm !== "substo" || !item.substoAdminOnly || locationAdmin)
        .map(item => realm === "substo" ? { ...item, setupPending: !isSubstoCrmPage(item.href) } : item),
    }))
    : groups
  const compact = variant === "desktop" && collapsed

  return (
    <TooltipProvider delayDuration={150}>
      <nav aria-label={label ?? (variant === "mobile" ? "Menu" : "Main")} className={clsx("fm-rail", compact ? "justify-items-center px-3.5" : "px-3")}>
        {visibleGroups.map((group, index) => group.disclosure ? (
          <NavDisclosure key={group.label} group={{ ...group, disclosure: group.disclosure }} variant={variant} compact={compact} />
        ) : (
          <div key={group.label || `primary-${index}`} className={clsx("fm-rail", compact && "justify-items-center")}>
            {group.label && <p className={clsx("fm-rail-group", compact && "fm-sr")}>{group.label}</p>}
            {group.items.map((item) => (
              <AdminNavLink key={`${item.label}:${item.href}`} item={item} variant={variant} collapsed={compact} />
            ))}
          </div>
        ))}
      </nav>
    </TooltipProvider>
  )
}
