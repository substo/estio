import { z } from "zod";
import { libraryReadHeader } from "@/lib/build/library-owner-check-api";
import { ownerLibraryReading } from "@/lib/build/library-check";
import { readBriefingPreview } from "@/lib/build/briefing-preview";
import { ownerBriefingPreviewRequest } from "@/lib/build/briefing-preview-api";
import { readProductOverview } from "@/lib/build/briefing-work";
import { readFeatureComments } from "@/lib/build/feature-comments";
import { featureCommentPageFor, featureCommentsFor, featureCommentsRequest, featureIdeasRequest } from "@/lib/build/feature-comments-api";
import { ownerOverview, ownerOverviewRequest } from "@/lib/build/product-overview-api";
import { ownerRequestActor, readOwnerRequest } from "@/lib/build/owner-request";
import { readPendingDecisions } from "@/lib/build/pending-decisions";
import { pendingDecisions, pendingDecisionsRequest } from "@/lib/build/pending-decisions-api";
import { ownerMemoryPage, ownerMemoryProse, ownerMemoryReceipt, ownerMemoryTarget, publicationOwnerRequest, type OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import { isOwnerMemoryConflict, ownerMemoryCommand, readOwnerMemory, writeOwnerMemory } from "@/lib/build/product-memory-store";
import { pinPublicationOwner } from "@/lib/build/publication-owner";
import { unfiledNotesRequest, unfiledNotesFor, readReviewNoteRequest, recentReviewNotes, recentReviewNotesRequest, reviewNoteDetail, reviewNotePageFor, reviewNotePageRequest, type ReviewHistoryRequest } from "@/lib/build/review-history-api";
import { readLibraryNoteFeatures } from "@/lib/build/review-note-features";
import { reviewNoteFeaturesFor, reviewNoteFeaturesRequest } from "@/lib/build/review-note-features-api";
import { unfiledLibraryReviewNotes, activeOwnerSession, lookupHistoryAvailable, readLibraryReviewNote, recentLibraryReviewNotes, pageLibraryReviewNotes, type ReviewHistoryEntry } from "@/lib/build/review-note-history";
import { readRoutingPreview } from "@/lib/build/routing-owner-preview";
import { routingPreviewFor, routingPreviewRequest } from "@/lib/build/routing-owner-preview-api";
import { observeRoutingPreview } from "@/lib/build/routing-audit-observation";
import { readRoutingStatus } from "@/lib/build/routing-owner-status";
import { routingStatusFor, routingStatusRequest } from "@/lib/build/routing-owner-status-api";
import { readSubjectDiscussions } from "@/lib/build/subject-discussions";
import { ownerDiscussions, ownerDiscussionsRequest } from "@/lib/build/subject-discussions-api";
import { BuildForbidden, ownerMode, withOwnerLookup, type BuildAdmin } from "@/lib/build/project-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };

const ownerMemoryRequest = z.discriminatedUnion("action", [
  ownerOverviewRequest, ownerDiscussionsRequest, ownerBriefingPreviewRequest, pendingDecisionsRequest,
  unfiledNotesRequest, recentReviewNotesRequest, readReviewNoteRequest, reviewNotePageRequest, reviewNoteFeaturesRequest, routingStatusRequest, routingPreviewRequest,
  featureCommentsRequest, featureIdeasRequest, publicationOwnerRequest,
  z.object({ action: z.literal("read"), target: ownerMemoryTarget,
    afterPosition: z.number().int().nonnegative().safe().optional() }).strict(),
  z.object({ action: z.literal("write"), target: ownerMemoryTarget,
    command: ownerMemoryCommand.refine(c => ownerMemoryProse.safeParse(c.reason).success &&
      (!("text" in c) || ownerMemoryProse.safeParse(c.text).success)) }).strict(),
]);

function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers });
}

type LookupRequest = Extract<OwnerMemoryRequest, { action: "read" | "overview" | "preview" }>;

async function lookup(input: LookupRequest, actor: BuildAdmin, includeCheck = false) {
  if (input.action === "preview") {
    const { app, question, selection } = input;
    if (selection && selection.app !== app) return failure(400, "Invalid product memory request");
    const result = await readBriefingPreview({ app, question, selection }, actor);
    if (result.status === "denied") throw new BuildForbidden();
    if (result.status === "unavailable" && result.reason === "read-failed") return failure(503, "Product memory unavailable");
    if (selection && result.reason === "identity") return failure(409, "Product memory conflict");
    return Response.json(includeCheck ? await ownerLibraryReading(result) : result, { headers });
  }
  if (input.action === "overview") {
    const overview = await readProductOverview(input.target, actor);
    if (overview.status === "denied") throw new BuildForbidden();
    if (overview.status === "unavailable") return failure(503, "Product memory unavailable");
    if (!("openWork" in overview)) return failure(409, "Product memory conflict");
    const value = ownerOverview.parse(overview);
    return Response.json(includeCheck ? await ownerLibraryReading(value) : value, { headers });
  }
  const page = await readOwnerMemory({ ...input.target, afterPosition: input.afterPosition }, actor);
  return Response.json(ownerMemoryPage.parse(page), { headers });
}

async function historyResponse(input: ReviewHistoryRequest, entry: ReviewHistoryEntry) {
  if (input.action === "unfiled-review-notes") {
    const page = await unfiledLibraryReviewNotes(input, entry);
    if (page === "conflict") return failure(409, "Filing changed");
    return Response.json(unfiledNotesFor(input).parse(page), { headers });
  }
  const result = input.action === "recent-review-notes"
    ? recentReviewNotes.parse(await recentLibraryReviewNotes(entry))
    : input.action === "page-review-notes"
      ? reviewNotePageFor(input).parse(await pageLibraryReviewNotes(input, entry))
      : reviewNoteDetail.parse(await readLibraryReviewNote(input.eventId, entry));
  return Response.json(result, { headers });
}

async function featureIndex(input: Extract<OwnerMemoryRequest, {action:"feature-comments" | "feature-ideas"}>,
  entry: Parameters<typeof readFeatureComments>[1]) {
  const ideasOnly = input.action === "feature-ideas";
  const result = await readFeatureComments(input.target, entry, input.after, ideasOnly);
  if (result === "conflict") return failure(409, "Product memory conflict");
  const schema = input.after === undefined ? featureCommentsFor(input.target) : featureCommentPageFor(input.target, input.after, undefined, ideasOnly);
  return Response.json(schema.parse(result), { headers });
}

async function routing(input: Extract<OwnerMemoryRequest,{action:"preview-review-note-routing" | "read-review-note-routing"}>,
  entry: Parameters<typeof readRoutingStatus>[1]) {
  if (input.action === "preview-review-note-routing") {
    const result = await readRoutingPreview(input, entry);
    if (result === "busy" || result === "changed") return failure(409, "Product memory conflict");
    const preview=routingPreviewFor(input.eventId, input.classificationRevision).parse(result);
    if (preview) observeRoutingPreview(entry,input,preview.advice);
    return Response.json(preview, { headers });
  }
  const result = await readRoutingStatus(input.eventId, entry, input.includeAttempts);
  if (result === "busy") return failure(409, "Product memory conflict");
  return Response.json(routingStatusFor(input.eventId,0,input.includeAttempts).parse(result), { headers });
}

export async function POST(request: Request) {
  try {
    if (ownerMode() !== "normal") {
      return await withOwnerLookup(request, "POST", async (actor, check) => {
        const comparison = process.env.DEARBUILD_OWNER_COMPARISON_ENABLED === "1" ?
          await pinPublicationOwner({request,actor,sessionId:(await activeOwnerSession()).sessionId}) : null;
        let input: OwnerMemoryRequest;
        try { input = await readOwnerRequest(request, ownerMemoryRequest); }
        catch { return failure(400, "Invalid product memory request"); }
        await check();
        if (input.action === "publication-summary" && comparison) {
          const summary = await comparison(input.edition);
          return summary ? Response.json(summary,{headers}) : failure(503,"Product memory unavailable");
        }
        if (input.action === "preview-review-note-routing" || input.action === "read-review-note-routing") {
          if (process.env.DEARBUILD_OWNER_ROUTING_READ_ENABLED !== "1" || !await lookupHistoryAvailable(actor))
            throw new BuildForbidden();
          const response = await routing(input,{request,actor,sessionId:(await activeOwnerSession()).sessionId});
          await check();
          return response;
        }
        if (input.action === "unfiled-review-notes" || input.action === "recent-review-notes" || input.action === "read-review-note" ||
            input.action === "page-review-notes" || input.action === "feature-comments" || input.action === "feature-ideas") {
          if (!await lookupHistoryAvailable(actor)) throw new BuildForbidden();
          const entry = {request, actor, sessionId:(await activeOwnerSession()).sessionId};
          await check();
          if (input.action === "feature-comments" || input.action === "feature-ideas") {
            const response = await featureIndex(input, entry);
            await check();
            return response;
          }
          return historyResponse(input, entry);
        }
        if (input.action !== "read" && input.action !== "overview" && input.action !== "preview")
          throw new BuildForbidden();
        return lookup(input, actor, request.headers.get(libraryReadHeader) === "v1");
      });
    }
    // The action is still unknown. Pin the Clerk session across the account
    // lookup and the body stream. Never take an identity from the payload.
    const initial = await activeOwnerSession();
    const actor = await ownerRequestActor(request);
    const current = await activeOwnerSession();
    if (initial.userId !== actor.clerkUserId || current.userId !== initial.userId ||
        current.sessionId !== initial.sessionId) throw new BuildForbidden();
    if (process.env.DEARBUILD_OWNER_MEMORY_ENABLED !== "1") return failure(404, "Product memory disabled");

    const entry = { request, actor, sessionId: initial.sessionId };
    const comparison = await pinPublicationOwner(entry);
    let input: OwnerMemoryRequest;
    try { input = await readOwnerRequest(request, ownerMemoryRequest); }
    catch { return failure(400, "Invalid product memory request"); }
    if (input.action === "publication-summary") {
      const summary = await comparison?.(input.edition);
      return summary ? Response.json(summary, { headers }) : failure(503, "Product memory unavailable");
    }
    if (input.action === "feature-comments" || input.action === "feature-ideas") return await featureIndex(input, entry);
    if (input.action === "preview-review-note-routing" || input.action === "read-review-note-routing")
      return await routing(input,entry);
    if (input.action === "suggest-review-note-features") {
      const result = await readLibraryNoteFeatures(input.eventId, entry);
      return Response.json(reviewNoteFeaturesFor(input.eventId).parse(result), { headers });
    }
    if (input.action === "unfiled-review-notes" || input.action === "recent-review-notes" || input.action === "read-review-note" || input.action === "page-review-notes")
      return await historyResponse(input, entry);
    if (input.action === "pending-decisions") {
      const result = await readPendingDecisions(actor);
      if (result.status === "denied") throw new BuildForbidden();
      if (result.status === "review") return failure(409, "Product memory conflict");
      if (result.status === "unavailable") return failure(503, "Product memory unavailable");
      return Response.json(pendingDecisions.parse(result), { headers });
    }
    if (input.action === "discussions") {
      const result = await readSubjectDiscussions(input.target, actor);
      if (result.status === "denied") throw new BuildForbidden();
      if (result.status === "unavailable") return failure(503, "Product memory unavailable");
      if (!("items" in result)) return failure(409, "Product memory conflict");
      return Response.json(ownerDiscussions.parse(result), { headers });
    }
    if (input.action !== "write") return await lookup(input, actor);
    const result = await writeOwnerMemory(request, { target: input.target, command: input.command }, actor);
    return Response.json(ownerMemoryReceipt.parse(result), { headers });
  } catch (error) {
    if (error instanceof BuildForbidden) return failure(403, "Forbidden");
    if (isOwnerMemoryConflict(error)) return failure(409, "Product memory conflict");
    return failure(503, "Product memory unavailable");
  }
}
