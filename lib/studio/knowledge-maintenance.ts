import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { StudioCommandError } from "./command-error";
import { StudioDbError, type StudioDb } from "./db";
import type { KnowledgeMaintenanceStatus } from "./knowledge-maintenance-policy";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { authorizeEstioSchedule } from "./schedule-authority";
import { studioDb } from "./studio-db";

type Candidate = {
  location_id: string;
  subject_id: string;
  app: "estio" | "substo";
  actor: string;
  work: "outline" | "facts" | "summaries";
  grant_id: string | null;
};

type Result = { outcome: string; checks?: number; summaries?: number };

export async function dispatchKnowledgeMaintenance(db: StudioDb) {
  const result = { queued: 0, checks: 0, summaries: 0, unconfirmed: 0 };
  const candidates = await db.rows<Candidate>(Prisma.sql`
    SELECT c.*, CASE WHEN c.work = 'outline' THEN
      studio.studio_knowledge_maintenance_subscription(c.location_id,c.app,c.actor)->>'grantId'
    END AS grant_id
    FROM studio.studio_knowledge_maintenance_candidates(8) c`);
  const deadline = Date.now() + 10_000;
  const authority = new Map<string, Promise<boolean>>();
  for (const candidate of candidates) {
    if (Date.now() >= deadline) break;
    const { location_id, subject_id, app, actor, work, grant_id } = candidate;
    try {
      if (app === "estio") {
        const key = JSON.stringify([location_id, actor]);
        if (!authority.has(key)) authority.set(key, authorizeEstioSchedule(db, location_id, actor));
        if (!await authority.get(key)) continue;
      }
      const run = await db.call<Result>("studio_knowledge_subject_maintenance", {
        p_location: location_id, p_subject: subject_id, p_app: app, p_user: actor, p_request: randomUUID(),
        p_action: work === "outline" ? "schedule" : work, p_run: grant_id,
      });
      if (run.outcome === "queued") result.queued++;
      result.checks += run.checks ?? 0;
      result.summaries += run.summaries ?? 0;
    } catch (error) {
      if (!(error instanceof StudioDbError) || !["42501", "P0002"].includes(error.code ?? "")) result.unconfirmed++;
    }
  }
  return result;
}

export async function readSubjectMaintenance(locationId: string, subjectId: string) {
  const access = await requireOwnStudioCommandLocation(locationId);
  return studioDb.call<KnowledgeMaintenanceStatus>("studio_knowledge_subject_maintenance", {
    p_location: access.locationId, p_subject: subjectId, p_app: access.app, p_user: access.userId,
    p_request: null, p_action: "read", p_run: null,
  }).catch((error: unknown) => {
    if (error instanceof StudioDbError && error.code === "P0002") return null;
    throw error;
  });
}

export async function changeSubjectMaintenance(locationId: string, subjectId: string, requestId: string,
  action: "start" | "approve" | "dismiss", runId: string | null) {
  if (![subjectId, requestId].every(isKnowledgeId) || (action === "start" ? runId !== null : !runId || !isKnowledgeId(runId))) {
    throw new StudioCommandError("Invalid maintenance request.");
  }
  const access = await requireOwnStudioCommandLocation(locationId);
  return studioDb.call<Result>("studio_knowledge_subject_maintenance", {
    p_location: access.locationId, p_subject: subjectId, p_app: access.app, p_user: access.userId,
    p_request: requestId, p_action: action, p_run: runId,
  }).catch((error: unknown) => {
    if (error instanceof StudioDbError) {
      if (error.code === "42501") throw new StudioCommandError("A Knowledge decision-maker is required.", 403);
      if (["40001", "23505", "KST01", "KST02"].includes(error.code ?? "")) {
        throw new StudioCommandError("This proposal changed. Reload the subject before reviewing it.", 409);
      }
    }
    throw error;
  });
}
