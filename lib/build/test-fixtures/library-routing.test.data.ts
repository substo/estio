import type { LibraryReviewNote } from "../review-note";
import type { RoutingPreviewInput } from "../routing-preview";

export type Discussion = RoutingPreviewInput["snapshot"]["conversations"][number];

export const preserveNotes = {
  eventId: "70000000-0000-4000-8000-000000000001",
  selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" },
  comment: "Keep my notes when I import the same video again.",
  goal: "Keep the original notes.",
} satisfies LibraryReviewNote;

export const flagDuplicate = {
  ...preserveNotes, eventId: "70000000-0000-4000-8000-000000000002",
  comment: "Warn me before I add a second copy.", goal: "Avoid duplicate imports.",
} satisfies LibraryReviewNote;

export const importVideo = { id: "synthetic-import-video", app: "estio", revision: 3 } as const;
const projectId = "synthetic-library-pilot";

export function discussion(talkId: string, changes: Partial<Discussion> = {}): Discussion {
  return {
    projectId, talkId, subject: { ...importVideo }, state: "idle", review: false, work: [],
    outcome: "match", destination: "verified", ...changes,
  };
}

// A test supplies every outcome comparison independently. The stored prose and
// page stay outside the projection, even for notes on the same control.
export function libraryRouting(
  conversations = [discussion("keep-notes")], note: LibraryReviewNote = preserveNotes,
): RoutingPreviewInput {
  const event = { projectId, eventId: note.eventId, editionKey: "estio" } as const;
  return {
    receipt: { ...event, recordedAt: "2026-12-19T10:00:00.000Z", status: "accepted" },
    association: {
      ...event, revision: 1, subject: { ...importVideo }, status: "confirmed",
      disposition: "request", outcome: "verified",
    },
    delivery: { ...event, state: "none" },
    snapshot: {
      ...event, classificationRevision: 1, subject: { ...importVideo }, coverage: "complete",
      worker: "online", planning: "withheld", conversations,
    },
  };
}

export function correctedRouting(state: "pending" | "uncertain" | "delivered") {
  const input = libraryRouting();
  input.delivery = { ...input.delivery, state, classificationRevision: 1, talkId: "keep-notes" };
  const collections = { ...importVideo, id: "synthetic-library-collections" };
  input.association = { ...input.association, revision: 2, subject: collections };
  input.snapshot = {
    ...input.snapshot, classificationRevision: 2, subject: collections,
    conversations: [discussion("keep-notes"), discussion("collection-notes", { subject: collections })],
  };
  return input;
}
