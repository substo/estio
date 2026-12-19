"use client"

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { ChevronLeft, ChevronRight } from "lucide-react"
import type { ReactNode } from "react"
import { formButtonClass } from "@/components/form/button"
import { cn } from "@/lib/utils"

/** Collapsible sidebar of the one application shell; contents come from the product configuration. */
export function AppSidebar({
  collapsed,
  appSurface = false,
  onCollapsedChange,
  logo,
  switcher,
  navigation,
  footer,
}: {
  collapsed: boolean
  appSurface?: boolean
  onCollapsedChange: (collapsed: boolean) => void
  logo: ReactNode
  switcher: ReactNode
  navigation: ReactNode
  footer: ReactNode
}) {
  const ToggleIcon = collapsed ? ChevronRight : ChevronLeft
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar"

  return (
    <aside
      data-app-sidebar
      className={cn("fm-sidebar relative hidden lg:sticky lg:top-0 lg:z-20 lg:block", appSurface ? "h-dvh" : "h-screen")}
    >
      <div className="flex h-full max-h-screen flex-col gap-2 overflow-hidden">
        <div className="flex h-14 w-full shrink-0 items-center justify-center px-2">
          {logo}
        </div>
        {switcher}
        <div className="flex-1 overflow-y-auto overflow-x-hidden py-1">
          {navigation}
        </div>
        <div className="shrink-0 pb-3 pt-1">{footer}</div>
      </div>
      <div className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2">
        <TooltipProvider delayDuration={150}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={toggleLabel}
                aria-expanded={!collapsed}
                className={formButtonClass({ variant: "surface", size: "icon-sm", className: "shadow-[var(--form-shadow-raised)]" })}
                onClick={() => onCollapsedChange(!collapsed)}
              >
                <ToggleIcon aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{toggleLabel}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </aside>
  )
}
