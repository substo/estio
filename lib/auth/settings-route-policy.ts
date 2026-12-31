/** Reviewed settings pages available on both Estio and Substo. */
const SUBSTO_SETTINGS_PAGES = new Set([
  "/settings",
  "/settings/connections",
  "/settings/ai",
  "/settings/ai/connections",
  "/settings/ai/voice",
  "/settings/ai/audio",
  "/settings/ai/images",
  "/settings/ai/character",
  "/settings/computer",
  "/settings/automation",
  "/settings/conversations",
  "/settings/voices",
  "/settings/general",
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

/** Retire product hints in bookmarks without touching OAuth callbacks or unrelated query parameters. */
export function cleanSettingsLink(pathname: string, search: URLSearchParams) {
  if (!isSettingsPath(pathname) && pathname !== "/account/connections") return null;
  if (!search.getAll("from").some(value => value === "studio" || value === "crm")) return null;
  const params = new URLSearchParams(search);
  params.delete("from", "studio");
  params.delete("from", "crm");
  return pathname + (params.size ? "?" + params : "");
}
