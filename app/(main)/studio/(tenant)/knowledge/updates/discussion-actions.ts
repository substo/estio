"use server";

import { z } from "zod";
import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { requireOwnStudioCommandLocation } from "@/lib/studio/paid-workspace";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { studioDb } from "@/lib/studio/studio-db";

const start = z.object({ requestId: z.string().uuid(), updateId: z.string().uuid(), message: z.string().trim().min(1).max(2000) }).strict();
const read = z.object({ updateId: z.string().uuid(), jobId: z.string().uuid() }).strict();

export type UpdateDiscussionResult = {
  status: "working" | "done" | "failed";
  reply?: string | null; skipReason?: string | null;
  revised?: { id: string; action: string; before: string | null; after: string; reasoning: string | null; topicId: string | null } | null;
};

async function scoped(expectedLocationId: string) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
  return { locationId, access: await requireOwnStudioCommandLocation(locationId) };
}

/** Starts the Knowledge agent on the owner's message about a pending update. It runs on the paired Mac. */
export async function startUpdateDiscussion(expectedLocationId: string, input: unknown) {
  return screenActionResult(async () => {
    const command = start.parse(input);
    const { locationId, access } = await scoped(expectedLocationId);
    const result = await studioDb.call<{ outcome: "queued" | "unavailable"; jobId?: string }>("studio_discuss_knowledge_update", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_request: command.requestId, p_update: command.updateId, p_message: command.message,
    });
    if (result.outcome !== "queued" || !result.jobId) throw new StudioCommandError("Your Mac is not ready to discuss this update. Open Studio on the Mac and try again.", 409);
    return { jobId: result.jobId };
  });
}

export async function readUpdateDiscussion(expectedLocationId: string, input: unknown) {
  return screenActionResult(async (): Promise<UpdateDiscussionResult> => {
    const command = read.parse(input);
    const { locationId, access } = await scoped(expectedLocationId);
    return studioDb.call<UpdateDiscussionResult>("studio_read_knowledge_discussion", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_update: command.updateId, p_job: command.jobId,
    });
  });
}

const ask = z.object({ requestId: z.string().uuid(), subjectId: z.string().uuid(), topicId: z.string().uuid().nullable().optional(), question: z.string().trim().min(1).max(2000) }).strict();
export type KnowledgeAnswer = { status: "working" | "done" | "failed"; reply?: string | null; proposed?: number; firstUpdateId?: string | null; citations?: Array<{ id: string; text: string; path: string | null }> };

/** A question about a subject, answered by the Knowledge agent from approved Knowledge with citations. */
export async function askKnowledge(expectedLocationId: string, input: unknown) {
  return screenActionResult(async () => {
    const command = ask.parse(input);
    const { locationId, access } = await scoped(expectedLocationId);
    const result = await studioDb.call<{ outcome: "queued" | "unavailable"; jobId?: string }>("studio_ask_knowledge", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_request: command.requestId, p_subject: command.subjectId,
      p_topic: command.topicId ?? null, p_question: command.question,
    });
    if (result.outcome !== "queued" || !result.jobId) throw new StudioCommandError("Your Mac is not ready to answer. Open Studio on the Mac and try again.", 409);
    return { jobId: result.jobId };
  });
}

export async function readKnowledgeAnswer(expectedLocationId: string, input: unknown) {
  return screenActionResult(async (): Promise<KnowledgeAnswer> => {
    const command = z.object({ jobId: z.string().uuid() }).strict().parse(input);
    const { locationId, access } = await scoped(expectedLocationId);
    return studioDb.call<KnowledgeAnswer>("studio_read_knowledge_answer", { p_location: locationId, p_app: access.app, p_user: access.userId, p_job: command.jobId });
  });
}
