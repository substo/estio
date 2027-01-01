"use client"

import { useEffect, type ReactNode } from "react"
import { AppLogo } from "@/components/app-logo"
import { ProductSwitcher, type ProductKey } from "@/components/product-switcher"
import { cn } from "@/lib/utils"
import { FormScope } from "@/components/form"
import { CrmRealmProvider } from "@/app/(main)/admin/_components/crm-realm"
import { AdminNavigationGroups } from "@/app/(main)/admin/_components/admin-navigation"
import { AdminLayoutPolicyProvider, useResolvedAdminLayoutPolicy } from "@/app/(main)/admin/_components/admin-layout-policy"
import { ImpersonationBanner } from "@/app/(main)/admin/_components/impersonation-banner"
import { PlatformAccessBanner } from "@/app/(main)/admin/_components/platform-access-banner"
import { StudioTenantProvider } from "@/app/(main)/studio/_components/studio-tenant-context"
import { TenantSessionGuard } from "@/app/(main)/studio/_components/tenant-session-guard"
import { AppHeader } from "./app-header"
import { AiUsageProvider } from "@/components/ai-usage/provider"
import { AppSidebar } from "./app-sidebar"
import { lastProductKey, productShellConfig, settingsNavGroup, settingsSidebar } from "./product-config"
import { SidebarPreferenceScript, useSidebarCollapsed } from "./sidebar-preference"
import { visibleSettingsSections, type SettingsSection } from "@/app/(main)/settings/_components/sections"
import type { AppShellData } from "./types"

/**
 * The one application shell (sidebar + header) for CRM, Studio and brand pages in
 * both apps. Products only supply configuration; the frame itself is identical, so
 * switching product never changes the header.
 */
export function AppShell({ product, children, settingsSections, ...shell }: AppShellData & {
  product: ProductKey
  children: ReactNode
  settingsSections?: SettingsSection[]
}) {
  const { app, activeLocationId, studioLocationId } = shell
  const [collapsed, setCollapsed] = useSidebarCollapsed()
  const layoutPolicy = useResolvedAdminLayoutPolicy()
  const { appSurface } = layoutPolicy
  const productConfig = productShellConfig(app, product, { locationId: activeLocationId, studioLocationId })
  const inSettings = settingsSections !== undefined
  useEffect(() => {
    if (inSettings) return
    try { sessionStorage.setItem(lastProductKey, product) } catch { /* Storage is optional. */ }
  }, [inSettings, product])
  useEffect(() => {
    if (!activeLocationId || shell.impersonating || shell.platformAccess || shell.tenantHost) return
    const visit = () => {
      if (document.visibilityState !== "visible") return
      void import("@/lib/access/opened").then(({ openedBusiness }) => openedBusiness(activeLocationId))
        .catch(() => console.warn("[Access] Could not record visit"))
    }
    visit()
    document.addEventListener("visibilitychange", visit)
    return () => document.removeEventListener("visibilitychange", visit)
  }, [activeLocationId, shell.impersonating, shell.platformAccess, shell.tenantHost])
  const role = activeLocationId ? (shell.locationAdmin ? "ADMIN" : "MEMBER") : null
  const sections = settingsSections ?? visibleSettingsSections(app, role, shell.tenantHost, shell.impersonating)
  const settings = settingsNavGroup(sections)
  const groups = inSettings ? settingsSidebar(settings, product) : productConfig.navGroups
  const footerGroups = inSettings ? undefined : [settings]
  const content = <>
    <AppHeader
      product={product}
      app={app}
      activeLocationId={activeLocationId}
      studioLocationId={studioLocationId}
      locations={shell.locations}
      platformLoginLocations={shell.platformLoginLocations}
      canViewAiUsage={shell.canViewAiUsage}
      macStatus={shell.macStatus}
      productConfig={productConfig}
      inSettings={inSettings}
      groups={groups}
      footerGroups={footerGroups}
      showSocialAccounts={!shell.tenantHost && !shell.impersonating}
      locationAdmin={shell.locationAdmin}
    />
    {(inSettings ? !shell.tenantHost : product === "studio") ? (
      <StudioTenantProvider locationId={activeLocationId}>
        <TenantSessionGuard locationId={activeLocationId} inSettings={inSettings} />
        {children}
      </StudioTenantProvider>
    ) : children}
  </>

  return (
    <CrmRealmProvider value={app}>
      <FormScope className="min-h-dvh">
      <SidebarPreferenceScript />
      {shell.impersonation ? <ImpersonationBanner context={shell.impersonation} /> : null}
      {shell.platformAccess ? <PlatformAccessBanner context={shell.platformAccess} /> : null}
      <div
        data-app-shell={appSurface ? "app-surface" : "default"}
        className={cn(
          "grid w-full lg:[grid-template-columns:var(--admin-sidebar-width,208px)_minmax(0,1fr)]",
          appSurface ? "h-dvh overflow-hidden" : "min-h-screen"
        )}
      >
        <AdminLayoutPolicyProvider value={layoutPolicy}>
          <AppSidebar
            collapsed={collapsed}
            appSurface={appSurface}
            onCollapsedChange={setCollapsed}
            logo={
              <AppLogo
                app={app}
                href={inSettings ? "/settings" : productConfig.homeHref}
                size="sm"
                showName
                url={shell.logoUrl}
                lightUrl={shell.lightUrl}
                iconOnly={collapsed}
                className={collapsed ? "justify-center" : "min-w-0"}
              />
            }
            switcher={inSettings ? null : <ProductSwitcher active={product} compact={collapsed} className={collapsed ? "mx-2" : "mx-3"} targets={productConfig.targets} />}
            navigation={<AdminNavigationGroups label={inSettings ? "Settings" : undefined} collapsed={collapsed} groups={groups} locationAdmin={shell.locationAdmin} />}
            footer={footerGroups && <AdminNavigationGroups label="Settings" collapsed={collapsed} groups={footerGroups} />}
          />
          <div className={cn("flex min-w-0 flex-col", appSurface && "h-full min-h-0 overflow-hidden")}>
            {activeLocationId && shell.aiUsageSessionId
              ? <AiUsageProvider app={app} locationId={activeLocationId} expectedSessionId={shell.aiUsageSessionId}>{content}</AiUsageProvider>
              : content}
          </div>
        </AdminLayoutPolicyProvider>
      </div>
      </FormScope>
    </CrmRealmProvider>
  )
}
