import type { NextRequest } from "next/server";
import { reviewEnabled } from "./dearbuild-review-http";
import { documentHeader, reviewNavigation } from "./review-navigation";

// Edge sees a normalized routing URL. Only nominate a continuation for
// finishReviewDocument. This value deliberately cannot pass the old page gate.
export function reviewContinuation(req: NextRequest) {
  const { pathname, origin } = req.nextUrl;
  if (!reviewEnabled() || req.method !== "GET" || req.headers.has(documentHeader) ||
      (pathname !== "/dearbuild" && pathname !== "/studio/library") ||
      req.nextUrl.protocol !== "https:" || req.url !== origin + pathname || req.nextUrl.href !== req.url ||
      !reviewNavigation(pathname, req.headers)) return null;
  return "continued:" + pathname;
}
