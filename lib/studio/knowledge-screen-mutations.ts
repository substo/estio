import "server-only";
import { revalidatePath } from "next/cache";
import { StudioCommandError } from "./command-error";
import {
  applyKnowledgeUpdate, createSubject, dismissKnowledgeUpdate, mergeTopics, moveTopic,
  renameSubject, renameTopic, setOurBusiness, undoKnowledgeUpdate, type KnowledgeUpdateResult,
} from "./knowledge-base";
import { StudioDbError } from "./db";
import { Prisma } from "@prisma/client";
import type { KnowledgeUpdateEdits } from "./knowledge-base";
import { studioDb } from "./studio-db";
import { executeReadingLevelCommand, startRetireCascade } from "./knowledge-reading-levels";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { editTopicBrief, requestSynthesis, type SynthesisRequestResult } from "./knowledge-synthesis";
import { subjectTemplates } from "./knowledge-subject-templates";
import type { ScreenActionResult, SubjectCommand, UpdateCommand } from "./knowledge-screen-commands";

export async function screenActionResult<T>(run: () => Promise<T>): Promise<ScreenActionResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    if (error instanceof StudioCommandError) return { ok: false, error: error.message, status: error.status };
    console.error("[studio-knowledge-screens] Command outcome unconfirmed", { type: error instanceof Error ? error.name : "unknown", message: error instanceof Error ? error.message.split("\n")[0].slice(0, 300) : String(error).slice(0, 300) });
    return { ok: false, error: "The result could not be confirmed. Retry to check the same request.", status: 503 };
  }
}

export async function executeSubjectCommand(locationId: string, command: SubjectCommand): Promise<{
  topicId: string | null;
  synthesis?: SynthesisRequestResult["outcome"];
}> {
  const { requestId } = command;
  let result;
  switch (command.action) {
    case "create":
      result = await createSubject(locationId, requestId, {
        name: command.name, template: command.template, lenses: subjectTemplates[command.template].lenses,
      });
      break;
    case "renameSubject":
      result = await renameSubject(locationId, requestId, command.subjectId, command.name);
      break;
    case "renameTopic":
      result = await renameTopic(locationId, requestId, command.topicId, command.name);
      break;
    case "move":
      result = await moveTopic(locationId, requestId, command.topicId, command.parentId);
      break;
    case "merge":
      result = await mergeTopics(locationId, requestId, command.topicId, command.intoId);
      break;
    case "ourBusiness":
      result = await setOurBusiness(locationId, requestId, command.subjectId);
      break;
    case "refresh":
      result = { topicId: command.topicId, synthesis: (await requestSynthesis(locationId, requestId, command.topicId)).outcome };
      break;
    case "editBrief":
      try {
        result = await editTopicBrief(locationId, requestId, command.topicId, command.layers);
      } catch (error) {
        if (error instanceof StudioDbError) {
          if (error.code === "22023") throw new StudioCommandError("Check the layers and cite current takeaways from this topic.");
          if (error.code === "42501") throw new StudioCommandError("A Location owner or admin is required.", 403);
          if (error.code === "P0002") throw new StudioCommandError("This topic is unavailable.", 404);
        }
        throw error;
      }
      break;
  }
  revalidatePath("/studio/knowledge", "layout");
  return result;
}

/** What happened to the cascade that follows a kept update: the takeaway's bullets, then the overviews above it. */
export type CascadeStart = "none" | "started" | "waiting";
/** `prepared` is set when the bullets prepared with the proposal were applied at once; `chainId` names the cascade to show. */
export type CascadeInfo = { cascade: CascadeStart; chainId?: string | null; prepared?: boolean };
export type UpdateOutcome = { updateId: string; result: ScreenActionResult<KnowledgeUpdateResult & { cascade?: CascadeStart; chainId?: string | null; prepared?: boolean }> };

/**
 * Saving a changed full text starts the cascade. The first step is queued now; SQL queues each later step only after the
 * one before it is applied or unchanged. A missing Mac never blocks the save: the step waits and the schedule sweep retries it.
 */
async function startCascade(locationId: string, updateId: string, result: KnowledgeUpdateResult): Promise<CascadeInfo> {
  const [row] = await studioDb.rows<{ action: string }>(Prisma.sql`
    SELECT action FROM studio.studio_knowledge_updates WHERE location_id=${locationId} AND id=${updateId}::uuid`);
  if (!row || row.action === "corroborate") return { cascade: "none" };
  try {
    if (row.action === "retire") {
      const started = await startRetireCascade(locationId, updateId);
      return { cascade: started.outcome === "queued" && !("waiting" in started) ? "started" : "waiting", chainId: started.cascadeId ?? null };
    }
    if (!result.newInsightId) return { cascade: "none" };
    // Kept as written: the bullets and headline were prepared with the proposal, so apply them now and start at the overviews.
    // Edited text, or levels that are not ready, fall through to the ordinary first step.
    const access = await requireOwnStudioCommandLocation(locationId);
    const prepared = await studioDb.call<{ outcome: string; chainId?: string | null; advanced?: string }>("studio_apply_prepared_update_levels", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_update: updateId, p_insight: result.newInsightId, p_route: null,
    }).catch(() => null);
    if (prepared?.outcome === "prepared") {
      return { cascade: prepared.advanced === "queued" || prepared.advanced === "complete" ? "started" : "waiting", chainId: prepared.chainId ?? null, prepared: true };
    }
    const queued = await executeReadingLevelCommand(locationId, {
      action: "queue", requestId: crypto.randomUUID(), kind: "takeaway", targetId: result.newInsightId,
    });
    return { cascade: queued.outcome === "queued" ? "started" : "waiting" };
  } catch {
    return { cascade: "waiting" };
  }
}

export async function executeUpdateCommand(locationId: string, command: UpdateCommand): Promise<UpdateOutcome[]> {
  const decide = (item: { action: "apply" | "dismiss" | "undo"; requestId: string; updateId: string; edits?: KnowledgeUpdateEdits }) =>
    screenActionResult(() => {
      switch (item.action) {
        case "apply": return applyKnowledgeUpdate(locationId, item.requestId, item.updateId, "owner", item.edits)
          .then(async applied => ({ ...applied, ...await startCascade(locationId, item.updateId, applied) }));
        case "dismiss": return dismissKnowledgeUpdate(locationId, item.requestId, item.updateId);
        case "undo": return undoKnowledgeUpdate(locationId, item.requestId, item.updateId);
      }
    });
  const outcomes: UpdateOutcome[] = [];
  const bulk = { bulkApply: "apply", bulkDismiss: "dismiss", bulkUndo: "undo" } as const;
  if (command.action === "bulkApply" || command.action === "bulkDismiss" || command.action === "bulkUndo") {
    // One after another: each Keep starts its own cascade, and the order is the order the owner chose.
    for (const item of command.items) {
      outcomes.push({ updateId: item.updateId, result: await decide({ action: bulk[command.action], ...item }) });
    }
  } else {
    outcomes.push({ updateId: command.updateId, result: await decide(command) });
  }
  if (outcomes.some(item => item.result.ok)) revalidatePath("/studio/knowledge", "layout");
  return outcomes;
}
