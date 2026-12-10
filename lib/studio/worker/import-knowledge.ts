import { Prisma } from "@prisma/client";
import { resolveLocationAiRoute, toStudioTextRoute } from "../../ai/location-ai-route";
import { StudioDbError, type StudioDb } from "../db";
import { authorizeEstioSchedule } from "../schedule-authority";
import { StudioJobError, type StudioJobHandler } from "./handlers";

export function createImportKnowledgeHandler(db: StudioDb, options: { waitMs?: number; pollMs?: number } = {}): StudioJobHandler {
  return async (job, context) => {
    // Retry admission only. Generation belongs to the existing outline batches.
    const delay = job.attempts <= 5 ? 60 : 900;
    const waitDelay = 10;
    let result: { state: string; outlineId?: string };
    try {
      let route: Record<string, unknown> | undefined;
      if (typeof job.payload.watchId === "string") {
        const authorization = await db.one<{ actor: string; app: "estio" | "substo"; sourceType: string | null }>(Prisma.sql`
          SELECT j.created_by_clerk_user_id AS actor,j.payload->>'app' AS app,w.source_type AS "sourceType" FROM studio.studio_jobs j
          LEFT JOIN studio.studio_knowledge_watches w ON w.location_id=j.location_id AND w.id::text=j.payload->>'watchId'
          WHERE j.id=${job.id}::uuid AND j.location_id=${job.location_id} AND j.lease_token=${job.lease_token}::uuid`);
        if (!authorization) throw new StudioDbError(403, "42501");
        const { actor, app } = authorization;
        if (app === "estio" && !await authorizeEstioSchedule(db, job.location_id, actor)) throw new StudioDbError(403, "42501");
        const decision = await resolveLocationAiRoute(job.location_id, authorization.sourceType === "code_changes" ? "knowledge_code" : "knowledge_extract", {
          background: true, actorId: actor, authorizedBackgroundMac: true,
        });
        route = decision.candidates.length ? toStudioTextRoute(decision) : { candidates: [] };
      }
      const start = () => db.call<{ state: string; outlineId?: string }>("studio_start_import_knowledge", {
        p_job_id: job.id, p_worker_id: context.workerId, p_lease_token: job.lease_token, p_route: route,
      });
      result = await start();
      // The Mac is still making the transcript: look again every few seconds inside this attempt instead of sleeping a minute (then fifteen)
      // between attempts, so extraction begins as soon as the transcript is saved and a long video does not use up the attempts.
      const deadline = Date.now() + (options.waitMs ?? 90_000);
      while (result.state === "waiting_transcript" && Date.now() < deadline && !context.signal.aborted) {
        await new Promise<void>(done => { const timer = setTimeout(done, options.pollMs ?? 3000); context.signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true }); });
        if (context.signal.aborted) break;
        result = await start();
      }
    } catch (error) {
      const code = error instanceof StudioDbError ? error.code : undefined;
      if (code === "P2010") throw new StudioJobError("knowledge_input_too_large", "This source exceeds the full extraction limit.", false);
      if (code === "P0002") throw new StudioJobError("knowledge_scope_unavailable", "This source or subject is unavailable for Knowledge intake.", false);
      if (code === "42501") throw new StudioJobError("knowledge_access_changed", "The importing account no longer has access to this source.", false);
      if (code === "22023") throw new StudioJobError("knowledge_invalid_input", "Studio couldn’t use the saved source evidence.", false);
      if (code === "P2020") {
        throw new StudioJobError("knowledge_route_wait", "Waiting for an extraction connection in the Location order.", true, delay);
      }
      if (code === "P2011") {
        throw new StudioJobError("knowledge_mac_wait", "Waiting for the importing account’s paired Mac subscription to be ready.", true, delay);
      }
      if (code === "P2012") throw new StudioJobError("knowledge_capacity", "Waiting for room in the Knowledge queue.", true, delay);
      throw new StudioJobError("knowledge_admission", "Studio couldn’t start extraction. It will check again.", true, delay);
    }
    if (result.state === "started" && result.outlineId) return { outlineId: result.outlineId };
    if (result.state === "waiting_transcript") throw new StudioJobError("knowledge_wait_transcript", "Waiting for the source transcript.", true, waitDelay);
    if (result.state === "no_evidence") throw new StudioJobError("knowledge_no_evidence", "Save a transcript or description to extract knowledge.", false);
    if (result.state === "source_changed") throw new StudioJobError("knowledge_source_changed", "The original source changed or was removed.", false);
    throw new StudioJobError("worker_lease_lost", "Studio lost the extraction lease.", false);
  };
}
