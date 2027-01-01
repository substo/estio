/**
 * estio.co public pages are the platform Location's builder site. Every path on
 * estio.co that is not an app path is served by the builder renderer
 * (`app/(public-site)/[domain]`, rewritten by middleware). This pure module owns
 * the list of app paths. A new top-level app route must be added here;
 * `estio-public-site-policy.test.ts` fails when one is missing.
 */

/** First path segments owned by the application: top-level routes, static roots and system paths. */
export const ESTIO_APP_PATH_ROOTS = [
  // Routes under app/(main) and app/(main)/(auth)
  "account", "admin", "dashboard", "dearbuild", "oauth", "platform", "print-preview", "select-location", "settings", "sso",
  "studio", "support-access-invalid", "whatsapp-bridge", "widget", "sign-in", "sign-up", "user-profile",
  // Other top-level folders of app/ (API, server actions, bundled fonts) and framework / Clerk paths
  "api", "actions", "fonts", "_next", "v1", ".well-known",
  // Root files of app/
  "favicon.ico", "icon.png", "robots.txt",
  // Root entries of public/
  "images", "logo.jpg", "manifest.webmanifest", "placeholder-house.png", "sw.js",
  "debug-images-page.jpg", "debug-info.txt", "debug-screenshot.jpg",
] as const;

const appPathRoots: ReadonlySet<string> = new Set(ESTIO_APP_PATH_ROOTS);

/** Exact application screens. All other nested /sign-up paths stay with Clerk. */
export function signupScreen(pathname: string): "status" | "reply" | "unsubscribe" | null {
  if (/^\/sign-up\/status\/?$/.test(pathname)) return "status";
  if (/^\/sign-up\/unsubscribe\/?$/.test(pathname)) return "unsubscribe";
  if (/^\/sign-up\/reply\/?$/.test(pathname)) return "reply";
  return null;
}

/** True when the path belongs to the application and must never be served by the builder. */
export function isEstioAppPath(pathname: string): boolean {
  if (signupScreen(pathname)) return true;
  const root = pathname.split("/").find((segment) => segment.length > 0);
  return root !== undefined && appPathRoots.has(root);
}

/** True when a GET/HEAD request on estio.co is served by the platform Location's builder site. */
export function isEstioPublicSiteRequest(method: string, pathname: string): boolean {
  return (method === "GET" || method === "HEAD") && !isEstioAppPath(pathname);
}


/** These token-bound links belong to Live Assist, outside website publication. */
export function isEstioWebsiteSessionPath(pathname: string): boolean {
  return /^\/(?:live-assist\/join|viewings\/session)\/[^/]+$/.test(pathname);
}
