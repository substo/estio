import { createHash, randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { reviewPath } from "@/lib/auth/host-routing-policy";
import {
  cookiePrefix, launchHeader, reviewEnabled, reviewHeaders, reviewInput, sameReviewHeaders,
} from "@/lib/auth/dearbuild-review-http";
import {
  checkReviewSession, endReviewSession, exchangeReviewGrant, issueReviewGrant,
} from "@/lib/build/review-authority";

function deny(status = 403) {
  return new Response(null, { status, headers: reviewHeaders });
}

// Bind the public random cookie selector as well as the independent tab proof.
// Renaming a cookie must not make its ticket usable under another launch.
function binding(proof: string, launch: string) {
  return createHash("sha256").update("dearbuild.review.http.v1:" + launch + ":" + proof).digest("hex");
}

function success(launch: string, kind: "grant" | "session" | "clear", secret = "") {
  const headers = new Headers(reviewHeaders);
  const age = kind === "grant" ? 30 : kind === "session" ? 600 : 0;
  const value = kind === "clear" ? "" : (kind === "grant" ? "g." : "s.") + secret;
  headers.set("Set-Cookie", `${cookiePrefix}${launch}=${value}; Path=${reviewPath}; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`);
  if (kind === "grant") headers.set(launchHeader, launch);
  return new Response(null, { status: 204, headers });
}

export async function POST(request: Request) {
  if (!reviewEnabled()) return deny(404);
  try {
    const input = reviewInput(request);
    if (!input || !sameReviewHeaders(request.headers, await headers())) return deny();
    if (input.action === "issue") {
      const launch = randomBytes(16).toString("hex");
      if (input.cookies.has(launch)) return deny();
      const grant = await issueReviewGrant(request, binding(input.proof, launch));
      return success(launch, "grant", grant.take());
    }
    const { action, proof, launch, secret } = input;
    const tab = binding(proof, launch);
    if (action === "exchange") {
      const session = await exchangeReviewGrant(request, tab, secret);
      return success(launch, "session", session.take());
    }
    if (action === "end") {
      await endReviewSession(request, tab, secret);
      return success(launch, "clear");
    }
    await checkReviewSession(request, tab, secret);
    return new Response(null, { status: 204, headers: reviewHeaders });
  } catch {
    // A replay, a different tab or an uncertain write must never clear or
    // replace another response's cookie, even after a committed exchange.
    return deny();
  }
}
