import "server-only";
import { Prisma } from "@prisma/client";
import { resolveLocationAiRoute, toStudioTextRoute } from "@/lib/ai/location-ai-route";
import type { StudioDb } from "./db";
import { StudioCommandError } from "./command-error";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { authorizeEstioSchedule } from "./schedule-authority";
import { studioDb } from "./studio-db";

export const readingLevelReviewSql = Prisma.sql`CASE WHEN l.target_id IS NOT NULL THEN jsonb_build_object(
  'state',l.state,'revision',l.updated_at::text,'jobId',l.job_id,'jobStatus',level_job.status,
  'proposal',CASE WHEN l.state='review' THEN level_job.result->'output' END,
  'parentName',level_job.payload#>>'{snapshot,parent,overview,name}',
  'cascadeId',level_job.payload#>>'{snapshot,cascade,id}') END`;

export type ReadingLevelCommand = {
  requestId: string; kind: "takeaway" | "topic"; targetId: string;
} & (
  { action: "queue" } | { action: "regenerate" } | { action: "consolidateCategories" } |
  { action: "editText" | "editLevels" | "accept" | "skip" | "policy"; input: Record<string, unknown> }
);

type Outcome = { outcome: "queued" | "current" | "review" | "route_unavailable" | "saved"; jobId?: string; reason?: string };

async function queue(db: StudioDb, locationId: string, app: "substo" | "estio", actor: string, requestId: string,
  kind: "takeaway" | "topic", targetId: string, background = false) {
  const decision = await resolveLocationAiRoute(locationId, "knowledge_reading_levels", {
    actorId: actor, only: ["device_codex", "device_claude"],
    ...(background ? { background: true, authorizedBackgroundMac: true } : {}),
  });
  if (!decision.candidates.length) return { outcome: "route_unavailable", reason: decision.stopReason ?? undefined } as const;
  return db.call<Outcome>("studio_queue_reading_levels", {
    p_location: locationId, p_app: app, p_user: actor, p_request: requestId,
    p_kind: kind, p_target: targetId, p_route: toStudioTextRoute(decision), p_backfill: false,
  });
}

export async function executeReadingLevelCommand(locationId: string, command: ReadingLevelCommand): Promise<Outcome> {
  const access = await requireOwnStudioCommandLocation(locationId);
  const { action, requestId, kind, targetId } = command;
  if (action === "regenerate" || action === "consolidateCategories") {
    // A whole branch or subject is reset from its current full text; the schedule sweep (and one bounded pass now) queues it.
    const call = action === "regenerate" ? "studio_regenerate_reading_levels" : "studio_consolidate_knowledge_categories";
    const result = await studioDb.call<Outcome>(call, {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_request: requestId,
      ...(action === "regenerate" ? { p_topic: targetId } : { p_subject: targetId }),
    });
    if (action === "regenerate") await dispatchReadingLevels(studioDb).catch(() => undefined);
    return result;
  }
  if (action === "queue") {
    const result = await queue(studioDb, locationId, access.app, access.userId, requestId, kind, targetId);
    if (result.outcome === "route_unavailable") throw new StudioCommandError(result.reason ?? "Connect a ready paired Mac. For cited reading levels, update it to Companion 40 or later.", 409);
    return result;
  }
  return studioDb.call<Outcome>("studio_change_reading_levels", {
    p_location: locationId, p_app: access.app, p_user: access.userId, p_request: requestId,
    p_kind: kind, p_target: targetId, p_action: action, p_input: command.input,
  });
}

/** Source writes commit independently of Mac readiness. The existing schedule retries admission. */
export async function dispatchReadingLevels(db: StudioDb) {
  const due = await db.call<{ location_id: string; target_kind: "takeaway" | "topic"; target_id: string;
    actor: string; app: "estio" | "substo" }[]>("studio_due_reading_levels", {});
  const result = { queued: 0, unconfirmed: 0 };
  const deadline = Date.now() + 10_000;
  for (const target of due) {
    if (Date.now() >= deadline) break;
    try {
      if (target.app === "estio" && !await authorizeEstioSchedule(db, target.location_id, target.actor)) continue;
      const run = await queue(db, target.location_id, target.app, target.actor, crypto.randomUUID(),
        target.target_kind, target.target_id, true);
      if (run.outcome === "queued") result.queued++;
    } catch {
      result.unconfirmed++;
    }
  }
  return { ...result, cascades: await dispatchKnowledgeCascades(db) };
}

/** A step that found no ready Mac waits in the table. Retry it, still strictly after the step before it. */
export async function dispatchKnowledgeCascades(db: StudioDb) {
  const due = await db.call<{ location_id: string; chain_id: string; actor: string; app: "estio" | "substo" }[]>("studio_due_knowledge_cascades", {});
  let advanced = 0;
  const deadline = Date.now() + 5_000;
  for (const chain of due) {
    if (Date.now() >= deadline) break;
    try {
      if (chain.app === "estio" && !await authorizeEstioSchedule(db, chain.location_id, chain.actor)) continue;
      const decision = await resolveLocationAiRoute(chain.location_id, "knowledge_reading_cascade", {
        actorId: chain.actor, only: ["device_codex", "device_claude"], background: true, authorizedBackgroundMac: true,
      });
      if (!decision.candidates.length) continue;
      const outcome = await db.call<string>("studio_advance_knowledge_cascade", {
        p_location: chain.location_id, p_chain: chain.chain_id, p_route: toStudioTextRoute(decision), p_retry: false,
      });
      if (outcome === "queued") advanced++;
    } catch {
      // The chain stays waiting and the next sweep retries it.
    }
  }
  return advanced;
}

/** Start the parent and subject checks for a retired takeaway. Their order is enforced in SQL. */
export async function startRetireCascade(locationId: string, updateId: string) {
  const access = await requireOwnStudioCommandLocation(locationId);
  return studioDb.call<{ outcome: string; cascadeId?: string }>("studio_start_retire_cascade", {
    p_location: locationId, p_app: access.app, p_user: access.userId, p_request: crypto.randomUUID(), p_update: updateId, p_route: null,
  });
}

/** Retry the stopped step of a chain. Earlier steps are already done, so the order still holds. */
export async function retryKnowledgeCascade(locationId: string, chainId: string) {
  await requireOwnStudioCommandLocation(locationId);
  return studioDb.call<string>("studio_advance_knowledge_cascade", { p_location: locationId, p_chain: chainId, p_route: null, p_retry: true });
}

