import "server-only";
import { revalidatePath } from "next/cache";
import { StudioCommandError } from "./command-error";
import {
  applyKnowledgeUpdate, createSubject, dismissKnowledgeUpdate, mergeTopics, moveTopic,
  renameSubject, renameTopic, setOurBusiness, undoKnowledgeUpdate, type KnowledgeUpdateResult,
} from "./knowledge-base";
import { knowledgeSynthesis } from "./knowledge-screens-adapters";
import { subjectTemplates } from "./knowledge-subject-templates";
import type { ScreenActionResult, SubjectCommand, UpdateCommand } from "./knowledge-screen-commands";

export async function screenActionResult<T>(run: () => Promise<T>): Promise<ScreenActionResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    if (error instanceof StudioCommandError) return { ok: false, error: error.message, status: error.status };
    console.error("[studio-knowledge-screens] Command outcome unconfirmed", { type: error instanceof Error ? error.name : "unknown" });
    return { ok: false, error: "The result could not be confirmed. Retry to check the same request.", status: 503 };
  }
}

export async function executeSubjectCommand(locationId: string, command: SubjectCommand): Promise<{ topicId: string | null }> {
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
      if (!knowledgeSynthesis.request) throw new StudioCommandError("Summary refresh is unavailable.", 404);
      await knowledgeSynthesis.request(locationId, requestId, command.topicId);
      result = { topicId: command.topicId };
      break;
  }
  revalidatePath("/studio/knowledge", "layout");
  return result;
}

export type UpdateOutcome = { updateId: string; result: ScreenActionResult<KnowledgeUpdateResult> };

export async function executeUpdateCommand(locationId: string, command: UpdateCommand): Promise<UpdateOutcome[]> {
  const decide = (item: Exclude<UpdateCommand, { action: "bulkApply" }>) =>
    screenActionResult(() => {
      switch (item.action) {
        case "apply": return applyKnowledgeUpdate(locationId, item.requestId, item.updateId, "owner", item.edits);
        case "dismiss": return dismissKnowledgeUpdate(locationId, item.requestId, item.updateId);
        case "undo": return undoKnowledgeUpdate(locationId, item.requestId, item.updateId);
      }
    });
  const outcomes: UpdateOutcome[] = [];
  if (command.action === "bulkApply") {
    for (const item of command.items) {
      outcomes.push({ updateId: item.updateId, result: await decide({ action: "apply", ...item }) });
    }
  } else {
    outcomes.push({ updateId: command.updateId, result: await decide(command) });
  }
  if (outcomes.some(item => item.result.ok)) revalidatePath("/studio/knowledge", "layout");
  return outcomes;
}
