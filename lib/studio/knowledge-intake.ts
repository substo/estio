import "server-only";
import { z } from "zod";
import { resolveLocationAiRoute } from "@/lib/ai/location-ai-route";
import { redactEvidenceSecrets } from "./companion/knowledge-conversation-redaction";
import { StudioDbError } from "./db";
import { StudioCommandError } from "./command-error";
import { requestImportedKnowledge } from "./import-knowledge";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";

const intake = z.object({ action: z.literal("intake"), requestId: z.string().uuid(), sourceId: z.string().uuid(), subjectId: z.string().uuid() }).strict();
const paste = z.object({ action: z.literal("paste"), requestId: z.string().uuid(), subjectId: z.string().uuid(), topicId: z.string().uuid().nullable(), text: z.string().min(1), localOnly: z.boolean().optional() }).strict();
const intakeCommand = z.discriminatedUnion("action", [intake, paste]);
const maxPasteBytes = 5_000_000;

// JSON can use six ASCII bytes to escape a single input byte, plus the fixed command fields.
export const knowledgeIntakeBodyLimit = 6 * maxPasteBytes + 1024;
export function readKnowledgeIntakeCommand(value: unknown) {
  const parsed = intakeCommand.safeParse(value);
  if (!parsed.success) throw new StudioCommandError("Invalid Knowledge intake.");
  return parsed.data;
}

export async function executeKnowledgeIntake(locationId: string, command: z.infer<typeof intakeCommand>) {
  try {
    if (command.action === "paste") {
      if (Buffer.byteLength(command.text, "utf8") > maxPasteBytes) {
        throw new StudioCommandError("Paste up to 5,000,000 bytes.", 413);
      }
      const body = Buffer.from(command.text, "utf8");
      if (body.toString("utf8") !== command.text) throw new StudioCommandError("Paste valid Unicode text.");
      const access = await requireOwnStudioCommandLocation(locationId);
      const submissionId = await studioDb.call<string>("studio_queue_knowledge_intake", {
        p_location: locationId, p_app: access.app, p_actor: access.userId, p_subject: command.subjectId,
        p_topic: command.topicId, p_submission: command.requestId, p_content: "\\x" + body.toString("hex"),
        p_display: redactEvidenceSecrets(command.text.replaceAll("\0", "�"), true),
        ...(command.localOnly ? { p_local_only: true } : {}),
      });
      // Route readiness can change before the Mac claims the saved paste.
      const decision = await resolveLocationAiRoute(locationId, "knowledge_paste", {
        actorId: access.userId, background: true, authorizedBackgroundMac: true, pasteSubjectId: command.subjectId, localOnly: command.localOnly,
      }).catch(() => null);
      const waitingReason = decision && !decision.candidates.length ? decision.stopReason : null;
      return waitingReason ? { submissionId, waitingReason } : { submissionId };
    }
    const result = await requestImportedKnowledge(locationId, command.sourceId, undefined, command.subjectId);
    if (result.state === "library_only") throw new StudioCommandError("Use Add to Knowledge from the video to confirm a destination.", 409);
    return result;
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "P0002") {
      throw new StudioCommandError(command.action === "paste" ? "Choose an available subject and topic." : "Choose an available subject and a saved source with evidence.", 409);
    }
    throw error;
  }
}
