import "server-only";
import { auth } from "@clerk/nextjs/server";
import { cookies, headers } from "next/headers";
import { ACTIVE_LOCATION_COOKIE } from "../auth/active-location";
import { reviewEnabled, validReviewDocumentCookies } from "../auth/dearbuild-review-http";
import { getHostBrandConfig, resolveHostBrand } from "../auth/host-brand";
import type { StudioAccess } from "../studio/access";

// Trusted page facts only. Use the complete, resolved searchParams and the
// actual saved-source result. A page cannot attest the original HTTP method.
type ReviewPage = { searchParams: object } & (
  | { path: "/dearbuild" }
  | { path: "/studio/library"; view: "sources"; locationId: string;
      access: Pick<StudioAccess, "app" | "locationId" | "userId" | "role"> }
);
type Hint = Readonly<{ account: string; session: string; location: string }>;

const origin = "https://estio.co";
const excluded = [
  "forwarded", "authorization", "proxy-authorization", "x-http-method-override", "x-action-forwarded",
  "rsc", "next-action", "next-url", "x-nextjs-data", "purpose", "sec-purpose", "x-purpose", "x-moz",
  "x-original-url", "x-original-host", "x-rewrite-url", "x-middleware-rewrite", "x-middleware-set-cookie",
  "x-middleware-override-headers",
];
const forwarding = ["x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-for"];
const override = /^x?(estio)?(dearbuild|build|review|studiotenant|project|location|actor|session|grant|tabproof|launch|realm|edition|environment|target|route)/;

function candidate(page: ReviewPage, h: Headers) {
  const host = h.get("host");
  if (host !== "estio.co" || resolveHostBrand(host, getHostBrandConfig()) !== "estio" ||
      h.get("x-forwarded-host") !== host || h.get("x-forwarded-proto") !== "https" ||
      (h.has("x-forwarded-port") && h.get("x-forwarded-port") !== "443") ||
      (h.has("origin") && h.get("origin") !== origin) ||
      h.get("sec-fetch-mode") !== "navigate" || h.get("sec-fetch-dest") !== "document" ||
      h.get("accept")?.toLowerCase().includes("text/x-component") ||
      excluded.some(name => h.has(name))) return false;
  for (const name of h.keys()) {
    const key = name.replace(/[^a-z0-9]/g, "");
    if (key.startsWith("nextrouter") || key.includes("prefetch") || key.startsWith("xmiddlewarerequest") ||
        (key.startsWith("xforwarded") && !forwarding.includes(name)) || key === "xorigin" || override.test(key)) return false;
  }
  const site = h.get("sec-fetch-site");
  if (page.path === "/dearbuild") return site === "same-origin" || (site === "none" && !h.has("referer"));
  return page.path === "/studio/library" && page.view === "sources" && page.access?.app === "estio" &&
    page.access.locationId === page.locationId && (page.access.role === "ADMIN" || page.access.role === "MEMBER") &&
    site === "same-origin" && h.get("sec-fetch-user") === "?1" && h.get("referer") === origin + "/dearbuild";
}

async function current(page: ReviewPage): Promise<Hint | null> {
  if (!reviewEnabled()) return null;
  const query = page.searchParams;
  if (!query || ![Object.prototype, null].includes(Object.getPrototypeOf(query)) || Object.keys(query).length) return null;
  const h = await headers();
  if (!candidate(page, h)) return null;
  const selected = (await cookies()).getAll(ACTIVE_LOCATION_COOKIE);
  const location = selected[0]?.value;
  if (selected.length !== 1 || !location || !/^[A-Za-z0-9_-]{1,255}$/.test(location) ||
      !validReviewDocumentCookies(h.get("cookie") ?? "", location) ||
      (page.path === "/studio/library" && location !== page.locationId)) return null;

  const { isAuthenticated, tokenType, sessionStatus, actor, userId, sessionId } = await auth();
  if (!isAuthenticated || tokenType !== "session_token" || sessionStatus !== "active" || actor != null ||
      !userId?.trim() || !sessionId?.trim() || (page.path === "/studio/library" && userId !== page.access.userId)) return null;
  return { account: userId, session: sessionId, location };
}

/** Private initial render hint only. Every operation still requires the real Review POST. */
export async function getReviewHostHint(page: ReviewPage): Promise<Hint | null> {
  try {
    const initial = await current(page);
    if (!initial) return null;
    const { checkReviewHostAccess } = await import("./review-authority");
    await checkReviewHostAccess(initial.account, initial.location, page.path === "/studio/library" ? page.access.role : undefined);
    const latest = await current(page);
    if (!latest || latest.account !== initial.account || latest.session !== initial.session ||
        latest.location !== initial.location) return null;
    return Object.freeze(initial);
  } catch {
    return null;
  }
}
