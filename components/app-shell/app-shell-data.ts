import "server-only";
import { auth } from "@clerk/nextjs/server";
import { getLocationConfig } from "@/lib/location-config/service";
import { headers } from "next/headers";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { canAccessAiUsageView } from "@/lib/ai/usage-summary-scope";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { listPlatformLocationLoginOptions } from "@/lib/auth/platform-location-options";
import type { ActiveLocationResolution } from "@/lib/auth/active-location";
import type { AppShellData, ShellApp } from "./types";

/**
 * Shell data for CRM and Studio from one resolved tenant, so the header, its widgets
 * and the product switch all describe the same Location in both products.
 */
export async function getAppShellData({ app, resolution, studioLocationId, impersonation }: {
  app: ShellApp;
  resolution: Pick<ActiveLocationResolution, "location" | "availableLocations" | "role" | "status" | "clerkUserId">;
  studioLocationId: string | null;
  impersonation: AppShellData["impersonation"];
}): Promise<AppShellData> {
  const location = resolution.location;
  const platformAdmin = await getPlatformAdminContext();
  const [siteConfig, platformLoginLocations, session] = await Promise.all([
    location ? getLocationConfig(location.id) : null,
    platformAdmin ? listPlatformLocationLoginOptions(platformAdmin.internalUserId) : null,
    auth(),
  ]);
  const platformMaster = resolution.availableLocations.find((option) => option.isPlatformMaster);
  const platformAccess = location?.access === "platform" && platformMaster && !impersonation
    ? { locationName: location.name || "this Location", platformLocationId: platformMaster.id, platformLocationName: platformMaster.name || "platform Location" }
    : null;
  const theme = siteConfig?.theme as { logo?: { url?: string; lightUrl?: string } } | null | undefined;
  const host = resolveHostBrand((await headers()).get("host"), getHostBrandConfig());
  const canViewAiUsage = Boolean(location) && !session.actor && canAccessAiUsageView("location", resolution.role === "ADMIN");
  return {
    app,
    activeLocationId: location?.id ?? null,
    locations: resolution.availableLocations.map((option) => ({ id: option.id, name: option.name })),
    platformLoginLocations,
    impersonation,
    platformAccess,
    logoUrl: theme?.logo?.url,
    lightUrl: theme?.logo?.lightUrl,
    // Same rule as getLocationAiUsageSummary: location-wide spend is for location admins.
    canViewAiUsage,
    aiUsageSessionId: !session.actor && session.userId === resolution.clerkUserId
      && (canViewAiUsage || (host === app && location?.access === "member")) ? session.sessionId : null,
    locationAdmin: resolution.role === "ADMIN",
    tenantHost: host === "tenant",
    canCheckMac: host === app && resolution.status === "authorized" && Boolean(resolution.clerkUserId)
      && location?.access === "member" && location.authRealm === app && resolution.role === "ADMIN" && !impersonation,
    studioLocationId,
  };
}
