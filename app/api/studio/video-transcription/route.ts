import { resumeLibraryImportKnowledge } from "@/lib/studio/import-knowledge";
import { z } from "zod";
import { isAllowedRequestOrigin } from "@/lib/auth/request-origin-policy";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { enqueueVideoSlidesRedo, enqueueVideoTranscription, ensureCitationTranscription } from "@/lib/studio/video-transcription";
import { StudioCommandError } from "@/lib/studio/command-error";
const schema = z.object({ recordId: z.string().uuid(), requestKey: z.string().uuid(), purpose: z.enum(["citation_timing", "retry_citation_timing"]).optional(), pass: z.literal("slides").optional() }).strict();
export const dynamic = "force-dynamic";
/** Explicit owner action: transcribe (or re-run, or confirm a suggestion) on the Account's own paired Mac. */
export const POST = withStudioRoute(async (request, { params }) => {
  const origin = request.headers.get("origin"); const requestOrigin = new URL(request.url).origin;
  if (!origin || request.headers.get("sec-fetch-site") === "cross-site" || !isAllowedRequestOrigin({ origin, requestOrigin, appUrl: requestOrigin, host: request.headers.get("host"),
    forwardedHost: request.headers.get("x-forwarded-host"), forwardedProto: request.headers.get("x-forwarded-proto") }))
    return Response.json({ error: "Request origin could not be verified." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const { locationId } = await studioRouteParams(params, request);
  const text = await request.text();
  let body: unknown = null;
  if (text.length <= 1024) {
    try { body = JSON.parse(text); } catch { /* malformed JSON */ }
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  try {
    const { recordId, requestKey, purpose, pass } = parsed.data;
    const result = pass === "slides" ? await enqueueVideoSlidesRedo(locationId, { recordId, requestKey: `ui-slides:${requestKey}` })
      : purpose
      ? await ensureCitationTranscription(locationId, recordId, purpose === "retry_citation_timing")
      : await enqueueVideoTranscription(locationId, { recordId, origin: "suggestion", requestKey: `ui:${requestKey}` });
    if (!pass && !purpose && result.status !== "not_queued" && result.transcriptionId) {
      await resumeLibraryImportKnowledge(locationId, recordId, result.transcriptionId).catch(() => undefined);
    }
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = error instanceof StudioCommandError ? error.status : 503;
    return Response.json({ error: status === 403 ? "Studio access denied." : status === 404 ? "This YouTube source is unavailable." : "Transcription could not be requested. Try again." }, { status, headers: { "Cache-Control": "no-store" } });
  }
});
