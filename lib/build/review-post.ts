import "server-only";
import { KeyObject, randomBytes } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { headers } from "next/headers";
import { reviewPath } from "@/lib/auth/host-routing-policy";
import {
  cookiePrefix, launchHeader, reservedReviewHeaders, reviewEnabled, reviewHeaders, reviewPostInput, sameReviewHeaders,
} from "@/lib/auth/dearbuild-review-http";
import {
  beginLibraryReviewLaunch, cancelLibraryReviewLaunch, collectLibraryReviewLaunch, exchangeReservedLibraryReviewDocument,
  checkReviewSession, endReviewSession, exchangeLibraryReviewDocument, exchangeReviewGrant, issueReviewGrant,
  readLibraryReviewOpening, submitLibraryReviewNote,
} from "./review-authority";
import {
  captureCorrelation, currentView, documentGrantProof, launchProof, samePublication, type ReviewPostEvidence,
} from "./review-document-evidence";
import type { LaunchDependencies } from "./review-launch-evidence";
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

type ReservedPost = LaunchDependencies & { readonly mode: "reserved" };
type Evidence = ReviewPostEvidence | ReservedPost | null;

// Issue and Check use the common document and session services. Separate the
// selectors at the HTTP boundary so neither can cross modes. The ticket proof
// binds all 32 hex characters. A renamed cookie cannot change that binding.
function selector(reserved: boolean) {
  const bytes = randomBytes(16);
  bytes[0] = (bytes[0] & 0x7f) | (reserved ? 0x80 : 0);
  return bytes.toString("hex");
}

// Do not infer the mode from an action, cookie or reference. Missing,
// incomplete or mixed dependencies must never select a weaker protocol.
function protocol(evidence: Evidence) {
  if (evidence === null) return { mode: "session" } as const;
  if ("mode" in evidence) {
    const { mode, key, read } = evidence;
    if (mode !== "reserved" || typeof read !== "function" || !(key instanceof KeyObject) ||
        key.type !== "secret" || key.symmetricKeySize !== 32 || "readServing" in evidence || "readLiveView" in evidence) return null;
    return { mode, key, read } as const;
  }
  if (typeof evidence.readServing !== "function" || typeof evidence.readLiveView !== "function" ||
      "key" in evidence || "read" in evidence) return null;
  return { mode: "document", evidence } as const;
}

async function activeSession() {
  const state = await auth();
  return state.isAuthenticated && state.sessionStatus === "active" && state.actor == null &&
    state.tokenType === "session_token" && state.userId?.trim() && state.sessionId?.trim() ? state.sessionId : null;
}

function empty() {
  return new Response(null, { status: 204, headers: reviewHeaders });
}

export async function handleReviewPost(request: Request, evidence: Evidence) {
  if (!reviewEnabled()) return deny(404);
  try {
    const ambient = await headers();
    const input = reviewPostInput(request);
    if (!input || !sameReviewHeaders(request.headers, ambient) || request.signal.aborted) return deny();

    const selected = protocol(evidence);
    if (!selected) return deny();
    const reserved = selected.mode === "reserved";
    if (reserved && (input.action === "note" || !reservedReviewHeaders(request.headers) || !reservedReviewHeaders(ambient) ||
        ["content-type", "content-length"].some(name => request.headers.get(name) !== ambient.get(name)))) return deny();
    if ("reservation" in input) {
      if (!reserved) return deny();
      if (input.action === "collect") {
        const delivery = await collectLibraryReviewLaunch(request, selected);
        if (!reviewEnabled() || request.signal.aborted) return deny();
        return new Response(delivery.take(), { headers: { ...reviewHeaders, "Content-Type": "text/plain" } });
      }
      if (input.action === "begin") await beginLibraryReviewLaunch(request, selected);
      else await cancelLibraryReviewLaunch(request, selected);
      return reviewEnabled() && !request.signal.aborted ? empty() : deny();
    }

    if (input.action !== "issue" && /^[89a-f]/.test(input.launch) !== reserved) return deny();
    const signedIn = reserved ? await activeSession() : null;
    if (reserved && !signedIn) return deny();
    const deliver = async () => (!reserved || signedIn === await activeSession()) && reviewEnabled() && !request.signal.aborted;
    if (input.action === "issue") {
      const launch = selector(reserved);
      if (input.cookies.has(launch)) return deny();
      const proof = selected.mode !== "session" ? documentGrantProof(launch, input.proof) : launchProof(launch, input.proof);
      const grant = await issueReviewGrant(request, proof);
      return await deliver() ? success(launch, "grant", grant.take()) : deny();
    }
    const { action, proof, launch, secret } = input;
    const tab = launchProof(launch, proof);
    if (action === "exchange") {
      let session;
      if (selected.mode !== "session") {
        if (!input.reference) return deny();
        session = reserved
          ? await exchangeReservedLibraryReviewDocument(request, input.reference, selected.read)
          : await exchangeLibraryReviewDocument(request, input.reference, selected.evidence.readServing);
      } else {
        if (input.reference !== null) return deny();
        session = await exchangeReviewGrant(request, tab, secret);
      }
      return await deliver() ? success(launch, "session", session.take()) : deny();
    }
    if (action === "end") {
      await endReviewSession(request, tab, secret);
      return await deliver() ? success(launch, "clear") : deny();
    }
    if (action === "note") {
      if (selected.mode !== "document") return deny();
      const { eventId, recordedAt } = await submitLibraryReviewNote(request, tab, secret,
        verifyDocument(request, captureCorrelation(secret, tab), selected.evidence));
      if (!reviewEnabled() || request.signal.aborted) return deny();
      return Response.json({ eventId, recordedAt }, { headers: reviewHeaders });
    }
    await checkReviewSession(request, tab, secret);
    return await deliver() ? empty() : deny();
  } catch {
    // A replay, a different tab or an uncertain write must never clear or
    // replace another response's cookie, even after a committed exchange.
    return deny();
  }
}
