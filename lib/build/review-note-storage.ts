import "server-only";
import { createHash, createHmac } from "node:crypto";
import type { BuildReviewNote } from "@prisma/client";
import { publication } from "./release-publication";
import { normalizeLibraryReviewNote } from "./review-note";

// A storage projection, never proof of authority. The caller must independently
// verify the active session and the serving publication before supplying these.
type Capture = {
  projectId: string;
  reviewerId: string;
  editionKey: "estio" | "substo";
  origin: string;
  environment: "production";
  sessionVerifier: string;
  release: { revision: string; buildId: string; fingerprint: string; at: string; slot: "blue" | "green" };
};

type Columns = Omit<BuildReviewNote, "recordedAt" | "selectionSource"> & { selectionSource?: "reviewer-reported" };

// Preserve the original insert column list, including for column-restricted writers.
export function reviewNoteColumns(bytes: Uint8Array, capture: Capture) {
  return columns(bytes, capture, null);
}

// Only a trusted server caller can choose this projection. No Note field selects it.
export function reportedReviewNoteColumns(bytes: Uint8Array, capture: Capture) {
  if (capture.projectId !== "estio-pilot" || capture.editionKey !== "estio" || capture.origin !== "https://estio.co" ||
      capture.environment !== "production" || !publication.safeParse(capture.release).success) return;
  return columns(bytes, capture, "reviewer-reported");
}

// An omitted insert column must still be compared on receipt recovery.
export function reviewNoteReceiptWhere(projectId: string, data: Columns) {
  return { projectId_eventId: { projectId, eventId: data.eventId }, ...data, selectionSource: data.selectionSource ?? null };
}

// Use the exact bounded body from the server reader, before reserialization.
// Keep only normalized public placement data, original prose and private digests.
function columns(bytes: Uint8Array, capture: Capture, selectionSource: "reviewer-reported" | null): Columns | undefined {
  if (bytes.length > 64 * 1024) return;
  const { projectId, reviewerId, editionKey, origin, environment, sessionVerifier, release } = capture;
  if (!/^[0-9a-f]{64}$/.test(sessionVerifier) || !release || !Number.isFinite(Date.parse(release.at)) ||
      !["blue", "green"].includes(release.slot) || !/^[0-9a-f]{40}$/.test(release.revision) ||
      !/^[0-9a-f]{64}$/.test(release.fingerprint) || typeof release.buildId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(release.buildId)) return;
  let source: string;
  let input: unknown;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    input = JSON.parse(source);
  } catch {
    return;
  }
  const note = normalizeLibraryReviewNote(input);
  if (!note) return;
  // Strict normalization preserves the field count. Duplicate names disappear
  // during JSON.parse, including escaped spellings of the same name.
  const fields = (json: string) => json.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length - 1;
  if (fields(source) !== fields(JSON.stringify(note))) return;

  const { eventId, comment, goal, selection } = note;
  const placement = selection.kind === "element" ? selection.placement : null;
  const { routeTemplate, viewportClass } = selection.kind === "element" ? selection.placement : selection;
  const region = selection.kind === "region" ? selection : null;
  const requestFingerprint = createHash("sha256").update(bytes).digest("hex");
  // Event-specific binding. Do not copy the ticket verifier or a cross-note
  // session identifier. Preserve publication precision even across a rebuild.
  const captureBinding = createHmac("sha256", Buffer.from(sessionVerifier, "hex")).update(JSON.stringify([
    ...(selectionSource ? ["dearbuild.review-note.v2", selectionSource, requestFingerprint] : ["dearbuild.review-note.v1"]),
    projectId, eventId, reviewerId, editionKey, origin, environment, routeTemplate,
    release.revision, release.buildId, release.fingerprint, release.at, release.slot,
  ])).digest("hex");
  return {
    projectId, eventId, reviewerId, editionKey, origin, environment, requestFingerprint, captureBinding,
    ...(selectionSource && { selectionSource }),
    releaseRevision: release.revision, buildId: release.buildId, sourceFingerprint: release.fingerprint,
    comment, goal: goal ?? null, routeTemplate, viewportClass, kind: selection.kind,
    placementKey: placement?.key ?? null, placementVersion: placement?.version ?? null,
    pointX: placement ? Math.round(placement.position.x * 1000) : null,
    pointY: placement ? Math.round(placement.position.y * 1000) : null,
    frame: region?.frame ?? null, regionLeft: region?.bounds.left ?? null, regionTop: region?.bounds.top ?? null,
    regionRight: region?.bounds.right ?? null, regionBottom: region?.bounds.bottom ?? null,
  };
}
