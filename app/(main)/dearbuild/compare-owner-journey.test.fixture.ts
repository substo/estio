import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { pageFeatureReview } from "@/lib/build/product-identity-api";
import { ownerMemoryReceipt, type OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import { scanSources, sourceFileId } from "@/lib/build/scanner";
import { openOwner } from "./offline-owner.test.fixture";

const file = "app/(main)/studio/(tenant)/library/page.tsx";
export const memory = "POST /api/build/product-memory";
const identity = "POST /api/build/product-identity";

const libraryPage = { primaryArea: "Studio", pageId: sourceFileId(file), pageRevision: 1 } as const;
export const importVideo = {
  id: "feature-abcdef01-2345-4678-9abc-000000000001", app: "both",
  name: "Import video", purpose: "Save a video URL in Library and retain human notes.",
} as const;
export const search = {
  id: "feature-abcdef01-2345-4678-9abc-000000000002", app: "estio",
  name: "Search saved sources", purpose: "Find existing Library sources by title.",
} as const;
export const renamed = "Import a video URL";
export const note = {
  eventId: "abcdef01-2345-4678-9abc-000000000003",
  comment: "  Import video kept my URL.\n\n  Keep my original notes 📝.  ",
  goal: "  Keep one copy.\nPreserve human notes.\n ",
  selection: { kind: "element", placement: {
    routeTemplate: "/studio/library", viewportClass: "narrow", key: "studio.library.add-source",
    version: 1, position: { x: 0.125, y: 0.5 },
  } },
} as const;
export const release = {
  revision: "a".repeat(40), buildId: "fixture-build", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123456+00:00", slot: "blue",
} as const;
export const guidance = "Reuse the existing source and keep its human notes.";

export async function openCompareOwner(t: TestContext, bin: string) {
  const previous = process.env.DEARBUILD_REVIEW_ENVIRONMENT;
  process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production";
  t.after(() => {
    if (previous === undefined) delete process.env.DEARBUILD_REVIEW_ENVIRONMENT;
    else process.env.DEARBUILD_REVIEW_ENVIRONMENT = previous;
  });
  const owner = await openOwner(t, bin, 390);
  const { db, project, admin, post } = owner;
  const { reconcile } = await import("@/lib/build/store");
  const { reviewNoteColumns } = await import("@/lib/build/review-note-storage");
  const membership = { projectId: project.projectId, userId: admin.internalUserId };
  await db.buildProjectMember.create({ data: { ...membership, role: "OWNER" } });
  const scan = scanSources(release.revision, [file], () => "export default function Library() { return null; }");
  assert.equal((await reconcile(project, scan)).changed, 1);
  assert.deepEqual(await post(identity, { action: "create-feature-from-page", ...libraryPage, ...importVideo }),
    { id: importVideo.id, revision: 1 });
  const searchProposal = { ...libraryPage, ...search };
  const review = pageFeatureReview.parse(await post(identity, { action: "review-page-features", ...searchProposal }));
  assert.deepEqual(review.features.map(feature => feature.id), [importVideo.id]);
  assert.deepEqual(await post(identity, { action: "create-feature-from-page", ...searchProposal,
    distinctPurpose: { confirmation: "different-purpose", review } }), { id: search.id, revision: 1 });

  const target = { subjectId: importVideo.id, nodeRevision: 1, kind: "feature", app: "estio" } as const;
  async function record(command: Extract<OwnerMemoryRequest, { action: "write" }>["command"], revision: number) {
    const receipt = ownerMemoryReceipt.parse(await post(memory, { action: "write", target, command }));
    assert.partialDeepStrictEqual(receipt, { recordId: command.recordId, eventId: command.eventId, revision, duplicate: false });
  }
  await record({ action: "feedback", recordId: "fixture-feedback", eventId: "fixture-feedback-event",
    expectedRevision: 0, submissionId: "fixture-submission", text: "A duplicate URL made a second copy.", reason: "Keep one source." }, 1);
  await record({ action: "draft", kind: "decision", recordId: "fixture-decision", eventId: "fixture-draft-event",
    expectedRevision: 0, feedbackRecordId: "fixture-feedback", feedbackRevision: 1,
    text: guidance, reason: "A single source keeps its notes in one place." }, 1);
  const reason = "The owner reviewed the duplicate URL behavior.";
  await record({ action: "accept", recordId: "fixture-decision", eventId: "fixture-accepted-event",
    expectedRevision: 1, draftEventId: "fixture-draft-event", activeRevision: null, reason }, 2);

  const data = reviewNoteColumns(Buffer.from(JSON.stringify(note)), {
    projectId: project.projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin: "https://estio.co",
    environment: "production", sessionVerifier: "d".repeat(64), release,
  });
  assert.ok(data);
  const { recordedAt } = await db.buildReviewNote.create({ data });

  const state = () => db.$transaction([
    db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }),
    db.buildReviewNoteAssociation.findMany({ orderBy: [{ eventId: "asc" }, { revision: "asc" }] }),
    db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany({ orderBy: { id: "asc" } }),
    db.buildControl.findMany({ orderBy: { id: "asc" } }),
    db.buildMemoryEvent.findMany({ orderBy: { position: "asc" } }),
    db.buildReviewTicket.findMany({ orderBy: { verifier: "asc" } }),
    db.buildJob.findMany({ orderBy: { id: "asc" } }),
    db.buildTalk.findMany({ orderBy: { id: "asc" } }),
    db.buildProjectMember.findMany({ orderBy: { userId: "asc" } }),
  ]);
  async function renameImport() {
    assert.deepEqual(await post(identity, { action: "confirm-feature", id: importVideo.id, revision: 1,
      app: importVideo.app, primaryArea: libraryPage.primaryArea, name: renamed, aliases: [importVideo.name], priorKeys: [] }),
    { id: importVideo.id, revision: 2 });
  }
  async function revokeOwner() {
    await db.buildProjectMember.update({ where: { projectId_userId: membership }, data: { revokedAt: new Date() } });
  }
  return { ...owner, recordedAt: recordedAt.toISOString(), reason, state, renameImport, revokeOwner };
}
