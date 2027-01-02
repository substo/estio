import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { providerHref, providerIds } from "@/lib/settings/connection-pages";

/** Reviewed settings pages available on both Estio and Substo. */
const SUBSTO_SETTINGS_PAGES = new Set([
  "/settings",
  "/settings/connections",
  "/settings/connections/whatsapp",
  "/settings/connections/whatsapp/linked-phone",
  "/settings/ai",
  "/settings/connections/social",
  ...providerIds.map(providerHref),
  "/settings/ai/voice",
  "/settings/ai/voice-enhancement",
  "/settings/ai/audio",
  "/settings/ai/images",
  "/settings/ai/character",
  ...Object.values(DEVICE_ROUTES),
  "/settings/automation",
  "/settings/conversations",
  "/settings/voices",
  "/settings/general",
  "/settings/billing",
  "/settings/general/profile",
  "/settings/website",
  "/settings/website/domains",
  "/settings/website/redirects",
  "/settings/knowledge",
  "/settings/notifications",
  "/settings/team",
]);

export function isSettingsPath(pathname: string): boolean {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

export function isSubstoSettingsPage(pathname: string): boolean {
  return SUBSTO_SETTINGS_PAGES.has(pathname);
}
