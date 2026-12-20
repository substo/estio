import "server-only";
import { ownerMode } from "./project-access";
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
  readLibraryReviewOpening, submitLibraryReviewNote, submitReservedLibraryReviewNote,
} from "./review-authority";
import {
  captureCorrelation, currentView, documentGrantProof, launchProof, samePublication, type ReviewPostEvidence,
} from "./review-document-evidence";
import type { LaunchDependencies, ReservedNoteEvidence } from "./review-launch-evidence";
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

type ReservedPost = LaunchDependencies & { readonly mode: "reserved"; readonly note?: ReservedNoteEvidence };
type Evidence = ReviewPostEvidence | ReservedPost | null;

// Issue and Check use the common document and session services. Separate the
// selectors at the HTTP boundary so neither can cross modes. The ticket proof
// binds all 32 hex characters. A renamed cookie cannot change that binding.
function selector(reserved: boolean) {
  const bytes = randomBytes(16);
  bytes[0] = (bytes[0] & 0x7f) | (reserved ? 0x80 : 0);
  return bytes.toString("hex");
}

function exactFields(value: unknown, ...keys: string[]) {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  return Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    return field?.enumerable && "value" in field;
  });
}

// Select and snapshot a complete server protocol before reading the body.
// Only omission of the note pair means launch-only reserved mode.
function protocol(evidence: Evidence) {
  if (evidence === null) return { mode: "session" } as const;
  if (!evidence || typeof evidence !== "object") return null;
  if ("mode" in evidence) {
    const withNote = "note" in evidence;
    if (!exactFields(evidence, "mode", "key", "read", ...(withNote ? ["note"] : []))) return null;
    const { mode, key, read } = evidence;
    if (mode !== "reserved" || typeof read !== "function" || !(key instanceof KeyObject) ||
        key.type !== "secret" || key.symmetricKeySize !== 32) return null;
    if (!withNote) return { mode, key, read, note: null } as const;
    const { note } = evidence;
    if (!note || !exactFields(note, "readAdmission", "readCapture")) return null;
    const { readAdmission, readCapture } = note;
    if (typeof readAdmission !== "function" || typeof readCapture !== "function") return null;
    return { mode, key, read, note: { readAdmission, readCapture } } as const;
  }
  if (!exactFields(evidence, "readServing", "readLiveView")) return null;
  const { readServing, readLiveView } = evidence;
  if (typeof readServing !== "function" || typeof readLiveView !== "function") return null;
  return { mode: "document", evidence: { readServing, readLiveView } } as const;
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
  if (ownerMode() !== "normal" || !reviewEnabled()) return deny(404);
  try {
    const ambient = await headers();
    const input = reviewPostInput(request);
    if (!input || !sameReviewHeaders(request.headers, ambient) || request.signal.aborted) return deny();

    const selected = protocol(evidence);
    if (!selected) return deny();
    const reserved = selected.mode === "reserved";
    if (reserved && (!reservedReviewHeaders(request.headers) || !reservedReviewHeaders(ambient) ||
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
    if (action === "note") {
      let receipt;
      if (reserved) {
        if (!selected.note) return deny();
        receipt = await submitReservedLibraryReviewNote(request, selected.note);
      } else {
        if (selected.mode !== "document") return deny();
        const tab = launchProof(launch, proof);
        receipt = await submitLibraryReviewNote(request, tab, secret,
          verifyDocument(request, captureCorrelation(secret, tab), selected.evidence));
      }
      const { eventId, recordedAt } = receipt;
      return await deliver() ? Response.json({ eventId, recordedAt }, { headers: reviewHeaders }) : deny();
    }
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
    await checkReviewSession(request, tab, secret);
    return await deliver() ? empty() : deny();
  } catch {
    // A replay, a different tab or an uncertain write must never clear or
    // replace another response's cookie, even after a committed exchange.
    return deny();
  }
}
