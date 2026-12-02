import "server-only";
import { resolveStudioTextCommand } from "./text-route";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";
import { highlightsForAgent } from "./source-page";
import { stripHighlights, withHighlights } from "./source-highlights";
import { recordLinkId } from "./record-link-policy";
import type { EvidenceUnit } from "./knowledge-outline";
import { SOURCE_ASSIST_MESSAGE_LIMIT } from "./source-assist-policy";
import type { readSourceAssistCommand, SourceAssistResult, SourceAssistSnapshot } from "./source-assist-policy";

export async function enqueueSourceAssist(locationId: string, command: ReturnType<typeof readSourceAssistCommand>) {
  const access = await requireOwnStudioCommandLocation(locationId);
  try {
    return await studioDb.call<{ reviewId: string; jobId: string }>("studio_enqueue_source_assist", {
      p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_command: await resolveStudioTextCommand(access, "source_assist", { ...command, message: withHighlights(command.message, await highlightsForAgent(access.locationId, command.sourceId), SOURCE_ASSIST_MESSAGE_LIMIT) }) });
  } catch (error) {
    if (error instanceof StudioDbError) {
      if (error.code === "P2013") throw new StudioCommandError("Save a transcript or description on this source first.");
      if (error.code === "P2010") throw new StudioCommandError(command.selection ? "Select fewer citations for this idea." : "This saved evidence exceeds the assistant limit. Use a shorter source.");
      if (error.code === "P2015") throw new StudioCommandError("The assistant is already working on this source. Wait for its answer.", 409);
      if (error.code === "P2016") throw new StudioCommandError("Your paired Mac must be ready with the updated companion, Text work, a subscription sign-in and capacity.");
      if (error.code === "22023" && command.provider === "openai") throw new StudioCommandError("Check that the Location OpenAI API key is saved, then try again.");
      if (error.code === "22023") throw new StudioCommandError("Your paired Mac must be ready with Text work and a subscription provider applied in Setup.");
    }
    throw error;
  }
}

export interface SourceAssistRun {
  id: string; status: "queued" | "running" | "done" | "failed"; error: string | null; provider: string; model: string; intent: string; message: string;
  stale: boolean; result: SourceAssistResult | null; sourceId: string; selectedOutline?: string; citedPassage?: Record<string, number>;
  citationUnits: Record<string, Pick<EvidenceUnit, "unitIndex" | "evidenceType" | "startSeconds" | "endSeconds">>;
  evidence: { selected: number; total: number; kind: "transcript" | "description" | "selection" }; citedAt: Record<string, number | null>;
}
type SourceAssistRow = { id: string; model: string; snapshot: SourceAssistSnapshot; result: SourceAssistResult | null;
  stale_at_completion: boolean | null; status: string; last_error_message: string | null; execution_provider: string; current: boolean };

function sourceAssistRows(access: NonNullable<Awaited<ReturnType<typeof getStudioAccess>>>, filter: Prisma.Sql, limit: number) {
  return studioDb.rows<SourceAssistRow>(Prisma.sql`
    SELECT r.id,r.model,r.snapshot,r.result,r.stale_at_completion,j.status,j.last_error_message,r.execution_provider,
      studio.studio_knowledge_snapshot_current(r.location_id,r.snapshot) AS current
    FROM studio.studio_idea_reviews r JOIN studio.studio_jobs j ON j.location_id=r.location_id AND j.id=r.job_id
    WHERE r.location_id=${access.locationId} AND r.actor_app=${access.app} AND r.created_by_clerk_user_id=${access.userId}
      AND r.workflow='knowledge_extract' AND r.snapshot->>'mode'='source_assist' AND ${filter}
    ORDER BY r.created_at DESC,r.id DESC LIMIT ${limit}`);
}

/** Both reads are scoped to the requesting account's own runs in the active Location and app. */
export async function getSourceAssistRun(locationId: string, reviewId: string): Promise<SourceAssistRun | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !recordLinkId(reviewId)) return null;
  const [row] = await sourceAssistRows(access, Prisma.sql`r.id=${reviewId}::uuid`, 1);
  return row ? sourceAssistView(row) : null;
}

export async function listSourceAssistRuns(access: NonNullable<Awaited<ReturnType<typeof getStudioAccess>>>, sourceId: string) {
  if (!recordLinkId(sourceId)) return [];
  const rows = await sourceAssistRows(access, Prisma.sql`r.snapshot#>>'{source,id}'=${sourceId}`, 20);
  return rows.reverse().map(sourceAssistView);
}

function sourceAssistView(row: SourceAssistRow): SourceAssistRun {
  const done = row.result !== null;
  const status = done ? "done" : row.status === "failed" || row.status === "cancelled" || row.status === "dead" ? "failed" : row.status === "running" ? "running" : "queued";
  const citedUnits = new Set(row.result?.citations.map(c => c.unitId));
  const cite = row.snapshot.units.filter(unit => citedUnits.has(unit.id));
  return { id: row.id, status, error: status === "failed" ? row.last_error_message ?? "The assistant could not complete. Start a new request." : null,
    provider: row.execution_provider, model: row.model, intent: row.snapshot.inputId, message: stripHighlights(row.snapshot.reaction ?? row.snapshot.focus), sourceId: row.snapshot.source.id,
    citationUnits: Object.fromEntries(cite.map(({ id, unitIndex, evidenceType, startSeconds, endSeconds }) =>
      [id, { unitIndex, evidenceType, startSeconds, endSeconds }])),
    selectedOutline: row.snapshot.selectedOutline,
    citedPassage: row.snapshot.selectedOutline ? Object.fromEntries(row.snapshot.units.map(unit => [unit.id, unit.unitIndex])) : undefined,
    stale: done ? row.stale_at_completion === true || !row.current : false, result: row.result,
    evidence: { selected: row.snapshot.coverage.selectedUnits, total: row.snapshot.coverage.totalUnits, kind: row.snapshot.selectedOutline ? "selection" : row.snapshot.units[0]?.id.startsWith("description") ? "description" : "transcript" },
    citedAt: Object.fromEntries((row.result?.citations ?? []).map(c => [c.unitId, row.snapshot.units.find(u => u.id === c.unitId)?.startSeconds ?? null])) };
}
