import { isEstioAppPath, signupScreen } from "./estio-public-site-policy";
import { SUBSTO_PLATFORM_SITE_INTERNAL_PATH, isSubstoSitePath } from "@/lib/substo-sites/policy";
import { isSubstoCrmPage, isSubstoCrmApi } from "./substo-crm-policy";
import { isSubstoSettingsPage } from "./settings-route-policy";
import type { HostBrand } from "./host-brand";

export const associationPath = "/api/build/review-note-association";
export const sharePath = "/api/build/review-guidance-share";
export const guidancePath = "/api/build/review-guidance";
export type OwnerPostPath = typeof associationPath | typeof sharePath | typeof guidancePath;
export function isOwnerPost(path: string): path is OwnerPostPath {
  return path === associationPath || path === sharePath || path === guidancePath;
}
export const pilotSetupPath = "/api/build/pilot-setup";
export const reviewPath = "/api/build/review";

function isPathOrNested(pathname: string, root: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`);
}

/** Only the named first-party entries can serve this namespace. Never fall through to a builder site. */
export function dearBuildRoute(pathname: string): "page" | "api" | "blocked" | null {
  if (pathname === "/api/build/library-feedback" || pathname === "/api/build/owner-panels" || pathname === "/api/build/owner-chat" ||
      pathname === "/api/build/context" || pathname === "/api/build/chat-relay" || pathname === reviewPath || pathname === pilotSetupPath || isOwnerPost(pathname)) return "api";
  if (/^\/(?:dearbuild|admin\/platform\/build)(?:\/design)?\/?$/.test(pathname)) return "page";
  if (/^\/api\/build(?:\/(?:worker|external|product-link|product-memory|product-identity))?\/?$/.test(pathname)) return "api";
  let path = pathname;
  try { path = decodeURIComponent(pathname); } catch { /* Still guard a literal root with a malformed suffix. */ }
  return /^\/+(?:dearbuild|admin\/platform\/build|api\/build)(?:\/|$)/i.test(path) ? "blocked" : null;
}

// Only starting a support session needs Platform authority. Keep existing session cleanup available.
export function platformRoute(pathname: string): "page" | "api" | "blocked" | null {
  let path = pathname;
  try { path = decodeURIComponent(pathname); } catch { /* Check the literal root below. */ }
  if (/^\/(?:admin\/)?platform(?:\/|$)/.test(pathname)) return "page";
  if (/^\/+(?:admin\/)?platform(?:\/|$)/i.test(path)) return "blocked";
  return /^\/+api\/platform\/(?:locations|impersonation\/start)(?:\/|$)/i.test(path) ? "api" : null;
}

export function isLegacyWebsitePath(pathname: string): boolean {
  try {
    return /^\/+sites(?:\/|$)/i.test(decodeURIComponent(pathname));
  } catch {
    return /^\/+sites(?:\/|$)/i.test(pathname);
  }
}

export function isPrivateWebsitePreviewPath(pathname: string): boolean {
  return /^\/admin\/content\/(?:pages|posts)\/[^/]+\/preview\/?$/.test(pathname);
}

export const YOUTUBE_TRENDS_WEBHOOK_PATH = "/api/webhooks/youtube-trends";
export const CLERK_PROFILE_WEBHOOK_PATH = "/api/webhooks/clerk-profile";

export type SubstoRouteKind = "root" | "auth" | "studio" | "settings" | "studio-api" | "crm" | "crm-api" | "profile" | "webhook" | "blocked";

/** Substo reaches reviewed application routes and never the tenant-site resolver. */
export function classifySubstoRoute(pathname: string): SubstoRouteKind {
  if (isLegacyWebsitePath(pathname)) return "blocked";
  if (pathname === CLERK_PROFILE_WEBHOOK_PATH || pathname === YOUTUBE_TRENDS_WEBHOOK_PATH) return "webhook";
  if (pathname === "/") return "root";
  if (signupScreen(pathname)) return "auth";
  if (isPathOrNested(pathname, "/sign-in") || isPathOrNested(pathname, "/sign-up")) return "auth";
  if (pathname.startsWith("/account/connections/")) return "profile";
  if (isPathOrNested(pathname, "/studio")) return "studio";
  if (isSubstoSettingsPage(pathname)) return "settings";
  if (isSubstoCrmPage(pathname) || pathname === "/select-location") return "crm";
  if (isSubstoCrmApi(pathname)) return "crm-api";
  if (isPathOrNested(pathname, "/api/studio")) return "studio-api";
  return "blocked";
}

/**
 * substo.com itself is the platform Location's builder site. A GET/HEAD request for `/` or for a site path
 * (a single page slug, `/blog`, `/blog/<slug>`, `/sitemap.xml`) that is not an app route is served from the
 * internal route `/sites/substo`. Returns that internal path, or null when the request is not a platform site page.
 */
export function substoPlatformSiteRewrite(method: string, pathname: string): string | null {
  if (method !== "GET" && method !== "HEAD") return null;
  if (pathname === "/") return SUBSTO_PLATFORM_SITE_INTERNAL_PATH;
  if (isEstioAppPath(pathname) || classifySubstoRoute(pathname) !== "blocked" || pathname.split("/")[1] === "sites") return null;
  const internal = `${SUBSTO_PLATFORM_SITE_INTERNAL_PATH}${pathname}`;
  return isSubstoSitePath(internal) ? internal : null;
}

/** Retain the existing Estio static/health bypass after enforcing Substo's boundary. */
export function skipsLegacyEstioMiddleware(pathname: string): boolean {
  // The previous matcher always included tRPC even when its path had a suffix.
  if (pathname.startsWith("/trpc")) return false;
  return pathname.startsWith("/api/health") || /\.(?:css|js|png|jpg|jpeg|gif|webp|svg|ico|csv|docx?|xlsx?|zip|webmanifest)/.test(pathname);
}

/** Ticket sign-in must stay on this origin and within the selected experience. */
export function safeAuthRedirect(value: string | null, brand: HostBrand, origin?: string): string {
  const fallback = brand === "substo" ? "/studio" : "/admin";
  if (!value || /[\\\x00-\x20]/.test(value) || value.startsWith("//")) return fallback;
  try {
    const base = origin ? new URL(origin).origin : "https://auth.invalid";
    if (!value.startsWith("/") && !origin) return fallback;
    const target = new URL(value, base);
    if (target.origin !== base || target.username || target.password) return fallback;
    if (brand === "substo" && !isSubstoCrmPage(target.pathname) && !isPathOrNested(target.pathname, "/studio") && !isSubstoSettingsPage(target.pathname) && !target.pathname.startsWith("/account/connections/")) return fallback;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch { return fallback; }
}

/** A recent hard handoff that returned to sign-in means the server rejected the session. */
export const SIGNED_IN_HANDOFF_WINDOW_MS = 15_000;

/**
 * Substo leaves a signed-in sign-in page with a full document load: in-app
 * navigation can replay a redirect cached while signed out and loop forever.
 */
export function signedInHandoff(brand: HostBrand, lastAttemptAt: number | null, now: number): "none" | "redirect" | "stalled" {
  if (brand !== "substo") return "none";
  if (lastAttemptAt !== null && now - lastAttemptAt >= 0 && now - lastAttemptAt < SIGNED_IN_HANDOFF_WINDOW_MS) return "stalled";
  return "redirect";
}
