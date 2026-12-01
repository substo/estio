import "server-only";
import { revalidatePath } from "next/cache";
import { StudioCommandError } from "./command-error";
import {
  applyKnowledgeUpdate, createSubject, dismissKnowledgeUpdate, mergeTopics, moveTopic,
  renameSubject, renameTopic, setOurBusiness, undoKnowledgeUpdate, type KnowledgeUpdateResult,
} from "./knowledge-base";
import { StudioDbError } from "./db";
import { editTopicBrief, requestSynthesis, type SynthesisRequestResult } from "./knowledge-synthesis";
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
