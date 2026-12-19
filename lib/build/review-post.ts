import "server-only";
import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { reviewPath } from "@/lib/auth/host-routing-policy";
import {
  cookiePrefix, launchHeader, reviewEnabled, reviewHeaders, reviewInput, sameReviewHeaders,
} from "@/lib/auth/dearbuild-review-http";
import {
  checkReviewSession, endReviewSession, exchangeLibraryReviewDocument, exchangeReviewGrant, issueReviewGrant,
  readLibraryReviewOpening, submitLibraryReviewNote,
} from "./review-authority";
import {
  captureCorrelation, currentView, documentGrantProof, launchProof, samePublication, type ReviewPostEvidence,
} from "./review-document-evidence";
import type { VerifyLibraryCapture } from "./review-note-capture";

function verifyDocument(request: Request, sessionBinding: string, evidence: ReviewPostEvidence): VerifyLibraryCapture {
  return async scope => {
    // Snapshot the live view before waiting for the ticket and fresh route
    // observations. The private correlation alone grants no authority.
    const live = await currentView(evidence.readLiveView, request, sessionBinding, scope);
    const opening = await readLibraryReviewOpening(request, sessionBinding, scope, evidence.readServing);
    if (!opening || !samePublication(opening, live.captured)) return null;
    return { routeTemplate: live.routeTemplate, view: live.view, serving: opening, captured: live.captured };
  };
}

function deny(status = 403) {
  return new Response(null, { status, headers: reviewHeaders });
}

function success(launch: string, kind: "grant" | "session" | "clear", secret = "") {
  const headers = new Headers(reviewHeaders);
  const age = kind === "grant" ? 30 : kind === "session" ? 600 : 0;
  const value = kind === "clear" ? "" : (kind === "grant" ? "g." : "s.") + secret;
  headers.set("Set-Cookie", `${cookiePrefix}${launch}=${value}; Path=${reviewPath}; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`);
  if (kind === "grant") headers.set(launchHeader, launch);
  return new Response(null, { status: 204, headers });
}

export async function handleReviewPost(request: Request, evidence: ReviewPostEvidence | null) {
  if (!reviewEnabled()) return deny(404);
  try {
    const ambient = await headers();
    const input = reviewInput(request);
    if (!input || !sameReviewHeaders(request.headers, ambient) || request.signal.aborted) return deny();
    // Select the protocol on the server. Missing evidence cannot turn a
    // document request into a session-only exchange.
    if (evidence !== null && (typeof evidence.readServing !== "function" || typeof evidence.readLiveView !== "function")) {
      return deny();
    }
    if (input.action === "issue") {
      const launch = randomBytes(16).toString("hex");
      if (input.cookies.has(launch)) return deny();
      const proof = evidence ? documentGrantProof(launch, input.proof) : launchProof(launch, input.proof);
      const grant = await issueReviewGrant(request, proof);
      return success(launch, "grant", grant.take());
    }
    const { action, proof, launch, secret } = input;
    const tab = launchProof(launch, proof);
    if (action === "exchange") {
      let session;
      if (evidence) {
        if (!input.reference) return deny();
        session = await exchangeLibraryReviewDocument(request, input.reference, evidence.readServing);
      } else {
        if (input.reference !== null) return deny();
        session = await exchangeReviewGrant(request, tab, secret);
      }
      if (!reviewEnabled() || request.signal.aborted) return deny();
      return success(launch, "session", session.take());
    }
    if (action === "end") {
      await endReviewSession(request, tab, secret);
      return success(launch, "clear");
    }
    if (action === "note") {
      if (!evidence) return deny();
      const { eventId, recordedAt } = await submitLibraryReviewNote(request, tab, secret,
        verifyDocument(request, captureCorrelation(secret, tab), evidence));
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
