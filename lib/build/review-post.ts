import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { reviewPath } from "@/lib/auth/host-routing-policy";
import {
  cookiePrefix, launchHeader, reviewEnabled, reviewHeaders, reviewInput, sameReviewHeaders,
} from "@/lib/auth/dearbuild-review-http";
import {
  checkReviewSession, endReviewSession, exchangeReviewGrant, issueReviewGrant, submitLibraryReviewNote,
} from "./review-authority";
import type { VerifyLibraryCapture } from "./review-note-capture";

// Only the server supplies this dependency. Each sample must independently
// verify the document for this request, launch-bound session and actor.
type VerifyReviewCapture = (
  request: Request, sessionBinding: string, scope: Parameters<VerifyLibraryCapture>[0],
) => ReturnType<VerifyLibraryCapture>;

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

export async function handleReviewPost(request: Request, verifyCapture: VerifyReviewCapture | null) {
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
    if (action === "note") {
      if (!verifyCapture) return deny();
      // Private correlation only. The transaction verifies the ticket itself.
      const sessionBinding = createHmac("sha256", Buffer.from(secret, "hex"))
        .update("dearbuild.review.capture.v1:" + tab).digest("hex");
      const { eventId, recordedAt } = await submitLibraryReviewNote(request, tab, secret,
        scope => verifyCapture(request, sessionBinding, scope));
      if (!reviewEnabled() || request.signal.aborted) return deny();
      return Response.json({ eventId, recordedAt }, { headers: reviewHeaders });
    }
    await checkReviewSession(request, tab, secret);
    return new Response(null, { status: 204, headers: reviewHeaders });
  } catch {
    // A replay, a different tab or an uncertain write must never clear or
    // replace another response's cookie, even after a committed exchange.
    return deny();
  }
}
