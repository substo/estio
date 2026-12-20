import { NextResponse, type NextRequest } from "next/server";
import { reviewContinuation } from "@/lib/auth/review-continuation";
import { finishReviewDocument, initialReviewDocument } from "@/lib/auth/review-document";

export default function middleware(req: NextRequest) {
  if (initialReviewDocument(req)) throw new Error("Unexpected original on stock Next");
  const candidate = reviewContinuation(req);
  const headers = new Headers(req.headers);
  headers.set("x-clerk-auth-status", "simulated");
  headers.set("x-fixture-url", req.url);
  // Exercise normal continuation, a Clerk-style identical rewrite and a
  // changed destination. The synthetic user agent can only force denial.
  const changed = headers.get("user-agent") === "fixture-change-query";
  const response = changed || req.nextUrl.pathname === "/studio/library"
    ? NextResponse.rewrite(changed ? req.url + "?other=1" : req.url, { request: { headers } })
    : NextResponse.next({ request: { headers } });
  finishReviewDocument(req, response, candidate);
  return response;
}
