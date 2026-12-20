import "server-only";
import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { reviewEnabled } from "../auth/dearbuild-review-http";
import { BuildForbidden } from "./project-access";
import { publication, type Publication } from "./release-publication";
import type { VerifyLibraryCapture } from "./review-note-capture";

type Scope = Parameters<VerifyLibraryCapture>[0];

// All readers are trusted, request-local dependencies. No defaults. The render
// reader must identify the original ingress and the artifact rendering this
// response independently of the current routing observation.
const serving = z.object({
  origin: z.literal("https://estio.co"),
  routeTemplate: z.literal("/studio/library"),
  view: z.literal("saved-sources"),
  serving: publication,
}).strict();
const initial = serving.extend({
  method: z.literal("GET"),
  originalTarget: z.literal("/studio/library"),
  initialDocument: z.literal(true),
  rendered: publication,
});
const liveView = serving.omit({ serving: true }).extend({ captured: publication });
export type ReadInitialDocument = (scope: Scope) => Promise<z.infer<typeof initial> | null>;
export type ReadServingPublication = (scope: Scope) => Promise<z.infer<typeof serving> | null>;
export type ReviewPostEvidence = Readonly<{
  readServing: ReadServingPublication;
  readLiveView: (request: Request, sessionBinding: string, scope: Scope) => Promise<z.infer<typeof liveView> | null>;
}>;

export async function currentView(read: ReviewPostEvidence["readLiveView"], request: Request,
  sessionBinding: string, scope: Scope) {
  return liveView.parse(await read(request, sessionBinding, scope));
}

function identity(p: Publication) {
  return [p.revision, p.buildId, p.fingerprint, p.slot, p.at];
}

export async function openingPublication(read: ReadInitialDocument, scope: Scope) {
  const { rendered, serving } = initial.parse(await read(scope));
  if (!reviewEnabled() || !samePublication(rendered, serving)) throw new BuildForbidden();
  return rendered;
}

export async function currentPublication(read: ReadServingPublication, scope: Scope) {
  const sample = serving.parse(await read(scope));
  if (!reviewEnabled()) throw new BuildForbidden();
  return sample.serving;
}

export function samePublication(a: Publication, b: Publication) {
  const other = identity(b);
  return identity(a).every((field, index) => field === other[index]);
}

// The opener receives only the commitment as its Issue proof. Exchange
// recomputes it from the receiver's two independent inputs.
export function documentCommitment(reference: string, proof: string) {
  return createHash("sha256").update("dearbuild.review.document.v1:" + reference + ":" + proof).digest("hex");
}

// A document grant must never redeem as an ordinary grant, even if the
// launcher sends the commitment itself as a proof to a session-only server.
export function documentGrantProof(launch: string, commitment: string, reported = false) {
  const domain = reported ? "dearbuild.review.report.grant.v1:" : "dearbuild.review.document.grant.v1:";
  return createHash("sha256").update(domain + launch + ":" + commitment).digest("hex");
}

// Match the existing private POST adapter. Never accept a supplied correlation
// value in place of reconstructing it from the actual selected credentials.
export function launchProof(launch: string, proof: string, reported = false) {
  const domain = reported ? "dearbuild.review.report.http.v1:" : "dearbuild.review.http.v1:";
  return createHash("sha256").update(domain + launch + ":" + proof).digest("hex");
}

export function captureCorrelation(session: string, tab: string) {
  return createHmac("sha256", Buffer.from(session, "hex")).update("dearbuild.review.capture.v1:" + tab).digest("hex");
}

export function openingDigest(session: string, verifier: string, publication: Publication, generation?: string) {
  const fields = ["dearbuild.review.opening.v1", verifier, ...identity(publication)];
  // The original publication-only reader cannot authorize a reserved session.
  if (generation !== undefined) fields.push("library-v1", generation);
  return createHmac("sha256", Buffer.from(session, "hex")).update(JSON.stringify(fields)).digest("hex");
}
