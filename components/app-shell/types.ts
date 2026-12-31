import type { ImpersonationBannerData } from "@/app/(main)/admin/_components/impersonation-banner"
import type { PlatformAccessBannerData } from "@/app/(main)/admin/_components/platform-access-banner"
import type { PlatformLocationLoginOption } from "@/lib/auth/platform-location-options"
import type { TenantOption } from "@/components/tenant-selector"
import type { InitialMacStatus } from "@/lib/studio/workspace/mac-status"

export type ShellApp = "estio" | "substo"

/** Everything the one application shell needs, resolved once on the server from the active tenant. */
export type AppShellData = {
  app: ShellApp
  /** The tenant (Prisma Location) shown in the header; header widgets act on this same tenant. */
  activeLocationId: string | null
  locations: TenantOption[]
  platformLoginLocations: PlatformLocationLoginOption[] | null
  /** Actor sessions can exist even when the banner details are unavailable. */
  impersonating: boolean
  impersonation: ImpersonationBannerData | null
  /** Set when a platform administrator views a Location they are not a member of. */
  platformAccess: PlatformAccessBannerData | null
  logoUrl?: string
  lightUrl?: string
  /** Location-wide AI spend is admin-only; known up front so its header slot never pops in or out. */
  canViewAiUsage: boolean
  aiUsageSessionId: string | null
  macStatus: { sessionId: string; snapshot: Promise<InitialMacStatus> } | null
  locationAdmin: boolean
  tenantHost: boolean
  /** Private Studio storage key for the active tenant (never a selection input). */
  studioLocationId: string | null
}
