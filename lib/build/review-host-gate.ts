import "server-only";
import { auth } from "@clerk/nextjs/server";
import { cookies, headers } from "next/headers";
import { ACTIVE_LOCATION_COOKIE } from "../auth/active-location";
import { reviewEnabled, validReviewDocumentCookies } from "../auth/dearbuild-review-http";
import { reviewNavigation } from "../auth/review-navigation";
import type { StudioAccess } from "../studio/access";

// Trusted page facts only. Use the complete, resolved searchParams and the
// actual saved-source result. A page cannot attest the original HTTP method.
type ReviewPage = { searchParams: object } & (
  | { path: "/dearbuild" }
  | { path: "/studio/library"; view: "sources"; locationId: string;
      access: Pick<StudioAccess, "app" | "locationId" | "userId" | "role"> }
);
export type LibraryReviewPage = Extract<ReviewPage, { path: "/studio/library" }>;
type Hint = Readonly<{ account: string; session: string; location: string }>;

async function current(page: ReviewPage): Promise<Hint | null> {
  if (!reviewEnabled()) return null;
  const query = page.searchParams;
  if (!query || ![Object.prototype, null].includes(Object.getPrototypeOf(query)) || Object.keys(query).length) return null;
  const h = await headers();
  if (!reviewNavigation(page.path, h)) return null;
  if (page.path === "/studio/library" && (page.view !== "sources" || page.access?.app !== "estio" ||
      page.access.locationId !== page.locationId || (page.access.role !== "ADMIN" && page.access.role !== "MEMBER"))) return null;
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
