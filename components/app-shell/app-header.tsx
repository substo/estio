"use client"

import Link from "next/link"
import { AppUpdateSlot } from "@/components/deploy/live-deploy-guard"
import { Menu } from "lucide-react"
import config from "@/config"
import ModeToggle from "@/components/mode-toggle"
import { MacStatusSlot } from "./mac-chip"
import { AICostBadge } from "@/components/ai-cost-badge"
import { AdminNotificationBell } from "@/components/notifications/admin-notification-bell"
import { ProductSwitcher, type ProductKey } from "@/components/product-switcher"
import { TenantHeaderSelector } from "@/components/tenant-header-selector"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { formButtonClass } from "@/components/form/button"
import { UserProfile } from "@/components/user-profile"
import { AdminNavigationGroups, type AdminNavGroup } from "@/app/(main)/admin/_components/admin-navigation"
import { QuickAssistStartButton } from "@/app/(main)/admin/viewings/sessions/_components/quick-assist-start-button"
import { appIdentity } from "@/lib/branding/app-identity"
import { VIEWING_SESSION_KINDS, VIEWING_SESSION_MODES } from "@/lib/viewings/sessions/types"
import type { ProductShellConfig } from "./product-config"
import type { AppShellData } from "./types"

/** Fixed slot for the usage badge so loading, and switching products, never moves the header items. */
export const AI_USAGE_SLOT_CLASS = "flex w-10 justify-end min-[900px]:w-auto min-[900px]:min-w-[13rem]"

/**
 * The one application header for CRM and Studio in every app. Products differ only by
 * configuration (menu and product-switch targets); the items, order and sizes are identical.
 */
export function AppHeader({
  product,
  app,
  activeLocationId,
  studioLocationId,
  locations,
  platformLoginLocations,
  canViewAiUsage,
  macStatus,
  productConfig,
  groups,
  inSettings,
  footerGroups,
  showSocialAccounts,
  locationAdmin,
}: Pick<AppShellData, "app" | "studioLocationId" | "activeLocationId" | "locations" | "platformLoginLocations" | "canViewAiUsage" | "macStatus"> & {
  product: ProductKey
  productConfig: ProductShellConfig
  groups?: AdminNavGroup[]
  inSettings?: boolean
  footerGroups?: AdminNavGroup[]
  showSocialAccounts?: boolean
  locationAdmin?: boolean
}) {
  // Live Assist is an Estio feature; it is offered from either product there.
  const liveAssist = app === "estio"
  // Notifications and AI usage are scoped to the tenant shown in the selector.
  const tenantWidgets = Boolean(activeLocationId)
  // CRM has no Studio navigation key. Both products use the same authorized Location.
  const macScopeMatches = studioLocationId === activeLocationId || ((inSettings || product === "crm") && studioLocationId === null)

  return (
    <header data-app-header className="fm-header !h-auto min-h-14 max-sm:!gap-0 max-sm:!px-2">
      <Sheet>
        <SheetTrigger className={formButtonClass({ variant: "ghost", size: "icon", className: "lg:!hidden" })} aria-label="Open menu">
          <Menu aria-hidden="true" />
        </SheetTrigger>
        <SheetContent
          side="left"
          className="flex w-[85vw] max-w-[320px] flex-col gap-0 border-0 p-0"
          onEscapeKeyDown={event => {
            if (event.target instanceof Element && event.target.closest('[data-nav-disclosure="open"]')) {
              event.preventDefault()
            }
          }}
        >
          <SheetHeader className="p-4 pb-2 text-left">
            <SheetTitle className="fm-h3">
              <Link href={inSettings ? "/settings" : productConfig.homeHref}>{appIdentity(app).name}</Link>
            </SheetTitle>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4 pt-2">
            {liveAssist && !inSettings ? (
              <QuickAssistStartButton
                label="Start Live Assist session"
                mode={VIEWING_SESSION_MODES.assistantLiveTranslate}
                sessionKind={VIEWING_SESSION_KINDS.twoWayInterpreter}
                variant="default"
                size="sm"
                className="w-full"
                icon="languages"
              />
            ) : null}
            {!inSettings && <ProductSwitcher active={product} targets={productConfig.targets} />}
            <AdminNavigationGroups variant="mobile" label={inSettings ? "Settings" : undefined} groups={groups ?? productConfig.navGroups} locationAdmin={locationAdmin} />
          </div>
          {footerGroups ? <div className="shrink-0 bg-form-soft p-3"><AdminNavigationGroups variant="mobile" label="Settings" groups={footerGroups} /></div> : null}
        </SheetContent>
      </Sheet>
      <TenantHeaderSelector app={app} product={product} inSettings={inSettings} activeLocationId={activeLocationId} locations={locations} platformLoginLocations={platformLoginLocations} />
      <div className="ml-auto flex shrink-0 items-center min-[375px]:gap-1 sm:gap-2">
        {liveAssist ? (
          <div className="hidden sm:flex">
            <QuickAssistStartButton
              label="Live Assist"
              mode={VIEWING_SESSION_MODES.assistantLiveTranslate}
              sessionKind={VIEWING_SESSION_KINDS.twoWayInterpreter}
              variant="outline"
              size="sm"
              icon="languages"
            />
          </div>
        ) : null}
        <AppUpdateSlot />
        {tenantWidgets ? <AdminNotificationBell /> : null}
        {activeLocationId && macStatus && macScopeMatches ? (
          <MacStatusSlot key={JSON.stringify([app, activeLocationId, macStatus.sessionId])} locationId={activeLocationId} {...macStatus} />
        ) : null}
        {tenantWidgets ? (
          <div className={canViewAiUsage ? AI_USAGE_SLOT_CLASS : "empty:hidden"}>
            <AICostBadge showSpend={canViewAiUsage} />
          </div>
        ) : null}
        {config?.auth?.enabled ? <UserProfile socialHref={showSocialAccounts ? "/settings/connections/social" : undefined} /> : null}
        <ModeToggle />
      </div>
    </header>
  )
}
