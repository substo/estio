import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import { initialReviewDocument, finishReviewDocument } from "@/lib/auth/review-document";
import { documentHeader } from "@/lib/auth/review-navigation";
import { forwardingRejection } from "@/lib/ops/action-forwarding";
import { APP_DOMAIN, APP_URL, SYSTEM_DOMAINS } from "@/lib/app-config";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { associationCandidate } from "@/lib/auth/association-request";
import { reviewContinuation } from "@/lib/auth/review-continuation";
import { reportedReviewMode, reviewEnabled, reviewHeaders, reviewPostInput } from "@/lib/auth/dearbuild-review-http";
import { getClerkBrandKeys, getSubstoClerkConfigConflicts, hasClerkEncryptionKey } from "@/lib/auth/clerk-runtime";
import { hasStudioDatabaseConfig } from "@/lib/studio/config";
import { isSubstoSitePath } from "@/lib/substo-sites/policy";
import { CLERK_PROFILE_WEBHOOK_PATH, YOUTUBE_TRENDS_WEBHOOK_PATH, classifySubstoRoute, dearBuildRoute, platformRoute, isOwnerPost, reviewPath, isLegacyWebsitePath, isPrivateWebsitePreviewPath, safeAuthRedirect, skipsLegacyEstioMiddleware, substoPlatformSiteRewrite } from "@/lib/auth/host-routing-policy";

import { isRedirectRequest } from "@/lib/website-redirects/policy";
import { isSettingsPath } from "@/lib/auth/settings-route-policy";
import { isEstioAppPath, isEstioPublicSiteRequest, isEstioWebsiteSessionPath } from "@/lib/auth/estio-public-site-policy";

const isProtectedRoute = createRouteMatcher(["/dashboard(.*)", "/forum(.*)", "/studio(.*)", "/settings", "/settings/(.*)", "/account/connections(.*)"]);
const getRequestBrand = (req: NextRequest) =>
  resolveHostBrand(req.headers.get("host"), getHostBrandConfig());

const clerkHandler = clerkMiddleware(async (auth, req: NextRequest) => {
  let hostname = req.headers.get("host");

  // Remove port if present (robust regex)
  hostname = hostname ? hostname.replace(/:\d+$/, "") : "";
  const url = req.nextUrl;
  const brand = getRequestBrand(req);
  if ((brand !== "tenant" || /^\/(admin|settings|api\/studio)(\/|$)/.test(url.pathname)) && !/^\/sign-(in|up)(\/|$)/.test(url.pathname) &&
      !isEstioPublicSiteRequest(req.method, url.pathname) && !url.pathname.startsWith("/api/webhooks/") &&
      !(url.pathname === "/studio/access-help" && req.method === "GET")) {
    const { userId, actor } = await auth();
    const entry = brand !== "tenant" && !actor && req.method === "GET" &&
      /^\/(admin|settings|studio|select-location|dashboard|account)(\/|$)/.test(url.pathname) &&
      !req.headers.has("next-router-prefetch") && req.headers.get("purpose") !== "prefetch";
    const access = userId ? await (await import("@/lib/access/store")).accessResult(
      brand === "substo" ? "substo" : "estio", userId, undefined, entry,
    ) : null;
    if (access && access !== "granted") {
      if (req.method !== "GET" || url.pathname.startsWith("/api/")) {
        return NextResponse.json({error:"Access requires approval"},{status:403});
      }
      if (brand !== "tenant" && access !== "denied") {
        const path = access === "restricted" ? "/studio/access-help?restricted=1" : "/studio/access-help";
        return NextResponse.redirect(new URL(path,req.url), {headers: {"Cache-Control":"private, no-store"}});
      }
      return NextResponse.redirect(new URL("/sign-up?access=required",req.url));
    }
  }
  // Review uses handler authorization. Never send this POST to a page or satellite.
  if (url.pathname === reviewPath || isOwnerPost(url.pathname)) return NextResponse.next();

  // Substo is a separate Clerk realm with an explicit CRM allowlist.
  if (getRequestBrand(req) === "substo") {
    const routeKind = classifySubstoRoute(url.pathname);
    if (routeKind === "root") {
      return NextResponse.redirect(new URL("/studio", req.url));
    }
    if (routeKind === "blocked") {
      return new NextResponse("Not Found", { status: 404 });
    }
    if (routeKind === "studio" || routeKind === "settings" || routeKind === "profile" || routeKind === "crm") await auth.protect();
    // Studio API handlers validate their Clerk user and workspace access, returning
    // JSON errors to clients instead of Clerk's page-oriented protect redirect.

    return NextResponse.next();
  }

  if (hostname === `www.${APP_DOMAIN}`) {
    const destination = new URL(req.url);
    destination.hostname = APP_DOMAIN;
    destination.protocol = "https:";
    destination.port = "";
    return NextResponse.redirect(destination, 308);
  }

  const searchParams = req.nextUrl.searchParams.toString();
  const path = `${url.pathname}${searchParams.length > 0 ? `?${searchParams}` : ""}`;

  // Helper: Create Internal Rewrite using ABSOLUTE URL
  const createInternalRewrite = (targetPath: string) => {
    const normalizedPath = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
    const destUrl = new URL(normalizedPath, req.url);

    console.log("[Middleware] Applying tenant rewrite");

    return NextResponse.rewrite(destUrl, {
      request: { headers: req.headers },
    });
  };

  // 1. System/Admin Domain Logic (estio.co, localhost)
  if (getRequestBrand(req) === "estio" || SYSTEM_DOMAINS.includes(hostname || "") || hostname === "clerk.estio.co") {
    // estio.co public pages are the platform Location's builder site; app paths are listed in the policy module.
    if (hostname === APP_DOMAIN && isEstioPublicSiteRequest(req.method, url.pathname)) {
      return createInternalRewrite(`/${APP_DOMAIN}${path}`);
    }
    if (isProtectedRoute(req) || dearBuildRoute(url.pathname) === "page" || platformRoute(url.pathname) === "page") {
      await auth.protect();
    }
    console.log("[Middleware] Handling system domain natively");
    const response = NextResponse.next();

    response.headers.set(
      'Content-Security-Policy',
      "frame-ancestors 'self' https://*.gohighlevel.com https://*.leadconnectorhq.com https://app.gohighlevel.com https://estio.co;"
    );
    return response;
  }

  // 2. Tenant Domain Logic (Public Website)
  const settingsPath = isSettingsPath(url.pathname);
  const isSystemPath =
    settingsPath ||
    url.pathname.startsWith("/admin") ||
    url.pathname.startsWith("/sso") ||
    url.pathname.startsWith("/api");

  if (isSystemPath) {
    const isHandshakePath =
      url.pathname.startsWith("/sso") ||
      url.pathname.startsWith("/api/clerk") ||
      url.pathname.startsWith("/api/auth-proxy") ||
      url.pathname.startsWith("/api/analytics") ||
      url.pathname.startsWith("/api/public-site-domain-health") ||
      url.pathname.startsWith("/v1/oauth_callback") ||
      url.pathname.startsWith("/api/webhooks") ||
      url.pathname.startsWith("/api/google");

    const isAuthPage =
      url.pathname.startsWith("/sign-in") ||
      url.pathname.startsWith("/sign-up");

    const { userId } = await auth();

    if (!userId && !isHandshakePath && !isAuthPage) {
      if (settingsPath || url.pathname.startsWith("/admin")) {
        const signInUrl = new URL("/sign-in", `https://${hostname}`);
        signInUrl.searchParams.set("redirect_url", url.pathname + url.search);
        return NextResponse.redirect(signInUrl);
      }
      const handshakeUrl = new URL("https://estio.co/sso/handshake");
      const publicUrl = new URL(url.pathname + url.search, `https://${hostname}`);
      handshakeUrl.searchParams.set("redirect_url", publicUrl.toString());
      return NextResponse.redirect(handshakeUrl);
    }

    if (isProtectedRoute(req)) {
      await auth.protect();
    }

    const hasSession = req.cookies.has("__session");
    const hasClientUat = req.cookies.has("__client_uat");
    const hasTicket = req.nextUrl.searchParams.has("__clerk_ticket");
    const isAuthPath =
      settingsPath ||
      url.pathname.startsWith("/admin") ||
      url.pathname.startsWith("/favorites") ||
      url.pathname.startsWith("/sign-in") ||
      url.pathname.startsWith("/sign-up");

    if ((hasSession || hasClientUat || hasTicket || isAuthPath) && !hostname.includes("estio.co")) {
      const requestHeaders = new Headers(req.headers);
      requestHeaders.set("x-enable-satellite", "true");

      const destUrl = new URL(path, req.url);

      return NextResponse.rewrite(destUrl, {
        request: { headers: requestHeaders }
      });
    } else {
      return createInternalRewrite(path);
    }
  } else {
    const mappedPath = `/${hostname}${url.pathname}${searchParams.length > 0 ? `?${searchParams}` : ""}`;
    return createInternalRewrite(mappedPath);
  }
}, (req) => {
  if (getRequestBrand(req) !== "substo") return {};
  const keys = getClerkBrandKeys("substo");
  return keys ? {
    publishableKey: keys.publishableKey,
    secretKey: keys.secretKey,
    signInUrl: "/sign-in",
    signUpUrl: "/sign-up",
  } : {};
});

type DomainResolution = {
  redirect?: boolean;
  canonicalHostname?: string;
  realm?: string;
  siteSlug?: string;
  published?: boolean;
  websiteRedirect?: { destination: string; status: number } | null;
};

function websiteRedirectResponse(rule: DomainResolution["websiteRedirect"]) {
  if (!rule || (rule.status !== 301 && rule.status !== 302)) return null;
  return new NextResponse(null, {
    status: rule.status,
    headers: { Location: rule.destination, "Cache-Control": "no-store" },
  });
}

function domainResolverUrl(hostname: string) {
  const resolverUrl = new URL("/api/public-site-domains/resolve", APP_URL);
  resolverUrl.searchParams.set("hostname", hostname);
  return resolverUrl;
}

async function platformRedirect(req: NextRequest, hostname: string, realm: "estio" | "substo") {
  if (!isRedirectRequest(req.method, req.nextUrl.pathname, realm)) return null;
  try {
    const resolverUrl = domainResolverUrl(hostname);
    resolverUrl.searchParams.set("path", req.nextUrl.pathname);
    const response = await fetch(resolverUrl, { cache: "no-store" });
    if (response.ok) {
      const result = await response.json() as DomainResolution;
      if (result.realm === realm && result.published) return websiteRedirectResponse(result.websiteRedirect);
    }
  } catch {
    console.error("[website-redirects] platform lookup unavailable");
  }
  return null;
}

/** Resolve the host before choosing either app's renderer or authentication realm. */
async function tenantDomainResponse(req: NextRequest) {
  const hostname = (req.headers.get("host") || "").replace(/:\d+$/, "");
  const url = req.nextUrl;
  try {
    const resolverUrl = domainResolverUrl(hostname);
    if (isRedirectRequest(req.method, url.pathname, "estio") || isRedirectRequest(req.method, url.pathname, "substo")) {
      resolverUrl.searchParams.set("path", url.pathname);
    }
    const resolverResponse = await fetch(resolverUrl, { cache: "no-store" });
    if (resolverResponse.status === 404) {
      return new NextResponse("Not Found", { status: 404 });
    }
    if (!resolverResponse.ok) {
      throw new Error(`Domain resolver returned ${resolverResponse.status}`);
    }
    const resolution = await resolverResponse.json() as DomainResolution;
    if (resolution.realm !== "estio" && resolution.realm !== "substo") return new NextResponse("Not Found", { status: 404 });
    const estioAppPath = resolution.realm === "estio" && (
      (isEstioAppPath(url.pathname) && url.pathname !== "/robots.txt") || isEstioWebsiteSessionPath(url.pathname)
    );
    if (!resolution.published && resolution.realm === "estio" && url.pathname === "/sign-in") {
      const signIn = new URL("/sign-in", APP_URL);
      const returnPath = safeAuthRedirect(url.searchParams.get("redirect_url"), "estio", APP_URL);
      if (isEstioAppPath(new URL(returnPath, APP_URL).pathname)) signIn.searchParams.set("redirect_url", returnPath);
      return NextResponse.redirect(signIn);
    }
    if (!resolution.published && !estioAppPath) return new NextResponse("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
    if (resolution.redirect && resolution.canonicalHostname && resolution.canonicalHostname !== hostname) {
      const destination = new URL(req.url);
      destination.protocol = "https:";
      destination.hostname = resolution.canonicalHostname;
      destination.port = "";
      return NextResponse.redirect(destination, { status: 308, headers: { "Cache-Control": "no-store" } });
    }
    if (resolution.published && !estioAppPath && isRedirectRequest(req.method, url.pathname, resolution.realm)) {
      const redirect = websiteRedirectResponse(resolution.websiteRedirect);
      if (redirect) return redirect;
    }
    if (resolution.realm === "substo") {
      const target = `/sites/${resolution.siteSlug}${url.pathname === "/" ? "" : url.pathname}`;
      if (!resolution.siteSlug || isEstioAppPath(url.pathname) || !isSubstoSitePath(target)) return new NextResponse("Not Found", { status: 404 });
      if (!["GET", "HEAD"].includes(req.method)) return new NextResponse("Method Not Allowed", { status: 405 });
      return withPublicSiteHeaders(NextResponse.rewrite(new URL(target + url.search, req.url)));
    }
  } catch {
    console.error("[public-site-domain] resolver unavailable");
    return new NextResponse("Domain resolution temporarily unavailable", {
      status: 503,
      headers: { "Retry-After": "30" },
    });
  }
  return null;
}

/** Headers of every public Substo website response: read-only, uncached, strict CSP. */
function withPublicSiteHeaders(response: NextResponse) {
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  return response;
}

// Standard Middleware for Production (Live Keys)
// With Live Keys, Clerk handles domain logic natively.
export default async function middleware(req: NextRequest, evt: any) {
  const path = req.nextUrl.pathname;
  if (path === reviewPath || (path !== "/dearbuild" && path !== "/studio/library" && !req.headers.has(documentHeader))) {
    return routeRequest(req, evt);
  }
  const candidate = reportedReviewMode() === "reported"
    ? (path === "/dearbuild" ? reviewContinuation(req) : null)
    : initialReviewDocument(req);
  const response = await routeRequest(req, evt);
  if (response) finishReviewDocument(req, response, candidate);
  return response;
}

async function routeRequest(req: NextRequest, evt: any) {
  // Reserve the entire namespace before any tenant resolution, public rewrite or static-file bypass.
  const buildRoute = dearBuildRoute(req.nextUrl.pathname);
  const adminRoute = buildRoute ?? platformRoute(req.nextUrl.pathname);
  if (adminRoute === "blocked" || (adminRoute && getRequestBrand(req) !== "estio")) {
    return new NextResponse("Not Found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  if (isLegacyWebsitePath(req.nextUrl.pathname)) {
    return new NextResponse("Not Found", { status: 404 });
  }
  const path = req.nextUrl.pathname;
  const association = isOwnerPost(path);
  const privatePost = association || req.nextUrl.pathname === reviewPath;
  const rejected = forwardingRejection(req.method, req.headers);
  if (rejected) {
    return new NextResponse(null, { status: rejected, headers: privatePost ? reviewHeaders : { "Cache-Control": "no-store" } });
  }
  if (privatePost) {
    const deny = () => new NextResponse(null, { status: association ? 403 : 404, headers: reviewHeaders });
    try {
      const mode = reportedReviewMode();
      const review = !association && mode !== "closed" && reviewEnabled() && reviewPostInput(req, mode === "reported");
      if (association ? !associationCandidate(req, path) : !review) return deny();
      const result = await clerkHandler(req, evt);
      if (!result || result.status !== 200 || result.headers.has("location")) return deny();
      if (review && "reservation" in review &&
          (result.headers.has("set-cookie") || result.headers.has("x-middleware-set-cookie"))) return deny();
      // Clerk can decorate NextResponse.next() as a rewrite to the same URL.
      const rewrite = result.headers.get("x-middleware-rewrite");
      if (rewrite !== null ? rewrite !== req.url : result.headers.get("x-middleware-next") !== "1") return deny();
      return result;
    } catch {
      return deny();
    }
  }
  if (isPrivateWebsitePreviewPath(req.nextUrl.pathname) && getRequestBrand(req) === "tenant") {
    return new NextResponse("Not Found", { status: 404 });
  }
  // Only these native device endpoints (bearer token, pairing device code, or the public app brand) bypass Clerk.
  if (/^\/api\/studio\/device\/(heartbeat|claim|extend|complete|fail|command|source_details_batch|brand|trends-lease|trends-share|trends-relay-token|pair\/start|pair\/poll)$/.test(req.nextUrl.pathname)) {
    return getRequestBrand(req) === "tenant" ? new NextResponse("Not Found", { status: 404 }) : NextResponse.next();
  }
  // This route authenticates its own subject-scoped bearer.
  if (req.nextUrl.pathname === "/api/studio/knowledge/coding-reader") {
    return getRequestBrand(req) === "tenant" ? new NextResponse("Not Found", { status: 404 }) : NextResponse.next();
  }
  // These exact webhook paths authenticate with their own signatures.
  if (req.nextUrl.pathname === CLERK_PROFILE_WEBHOOK_PATH || req.nextUrl.pathname === YOUTUBE_TRENDS_WEBHOOK_PATH) {
    return getRequestBrand(req) === "tenant" ? new NextResponse("Not Found", { status: 404 }) : NextResponse.next();
  }
  if (getRequestBrand(req) === "tenant") {
    if (req.nextUrl.pathname === "/api/public-site-domain-health") return NextResponse.next();
    const response = await tenantDomainResponse(req);
    if (response) return response;
  }
  if (getRequestBrand(req) === "substo") {
    // Public websites are read-only and independent of Clerk/Studio readiness.
    // substo.com's own pages are the platform Location's website, served from the root of the host.
    const platformSite = substoPlatformSiteRewrite(req.method, req.nextUrl.pathname);
    if (platformSite) {
      if ((req.headers.get("host") || "").replace(/:\d+$/, "") === "substo.com") {
        const redirect = await platformRedirect(req, "substo.com", "substo");
        if (redirect) return redirect;
      }
      return withPublicSiteHeaders(NextResponse.rewrite(new URL(`${platformSite}${req.nextUrl.search}`, req.url)));
    }
    if (classifySubstoRoute(req.nextUrl.pathname) === "blocked") {
      return new NextResponse("Not Found", { status: 404 });
    }
    const conflicts = getSubstoClerkConfigConflicts();
    if (conflicts.length) {
      console.error("[Substo auth] Remove conflicting global Clerk settings", conflicts);
      return new NextResponse("Substo Clerk configuration conflicts with shared routing settings", { status: 503 });
    }
    if (!getClerkBrandKeys("substo") || !hasClerkEncryptionKey() || !hasStudioDatabaseConfig()) {
      return new NextResponse("Substo Studio is not configured", {
        status: 503,
        headers: { "Retry-After": "60" },
      });
    }
  } else if (skipsLegacyEstioMiddleware(req.nextUrl.pathname)) {
    return NextResponse.next();
  }
  if ((req.headers.get("host") || "").replace(/:\d+$/, "") === APP_DOMAIN && isEstioPublicSiteRequest(req.method, req.nextUrl.pathname)) {
    const redirect = await platformRedirect(req, APP_DOMAIN, "estio");
    if (redirect) return redirect;
  }
  const res = await clerkHandler(req, evt);
  if (res && isPrivateWebsitePreviewPath(req.nextUrl.pathname)) {
    res.headers.set("Cache-Control", "private, no-store");
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return res;
}

export const config = {
  runtime: "nodejs",
  matcher: [
    '/((?!_next/static/|_next/image|favicon\\.ico$|images/).*)',
    '/(api|trpc)(.*)',
  ],
};
