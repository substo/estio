import "server-only";
import { StudioCommandError } from "./command-error";
import { redactConversation } from "./companion/knowledge-conversation-redaction";
import { StudioDbError } from "./db";
import { editorialCommand, type EditorialCommand, type EditorialMemory } from "./knowledge-editorial-policy";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";

export async function knowledgeEditorialMemory(
  locationId: string, subjectId: string, command?: EditorialCommand,
): Promise<EditorialMemory> {
  const access = await requireOwnStudioCommandLocation(locationId);
  const input = command === undefined ? undefined : editorialCommand.safeParse(command);
  if (!isKnowledgeId(subjectId) || input && !input.success) {
    throw new StudioCommandError("Check the editorial preference and try again.");
  }
  const data = input?.data;
  if (data && "instruction" in data && redactConversation(data.instruction).redactions) {
    throw new StudioCommandError("Use editorial guidance without private contact details or credentials.");
  }

  try {
    return await studioDb.call<EditorialMemory>("studio_knowledge_editorial_memory", {
      p_location: access.locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId,
      ...(data ? { p_action: data.action, p_input: data } : {}),
    });
  } catch (error) {
    if (!(error instanceof StudioDbError)) throw error;
    if (error.code === "42501") throw new StudioCommandError("An owner or admin account is required.", 403);
    if (error.code === "P0002") throw new StudioCommandError("This subject is no longer available.", 404);
    if (error.code === "23505" || error.code === "40001") {
      throw new StudioCommandError("Editorial memory changed. Open it again to see the current preferences.", 409);
    }
    if (error.code === "KN001") throw new StudioCommandError("Forget a saved preference before adding another.", 409);
    throw error;
  }
}
