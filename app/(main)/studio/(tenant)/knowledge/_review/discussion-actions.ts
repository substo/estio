"use server";

import { z } from "zod";
import { knowledgeAnswerScope, type KnowledgeAnswerTurn } from "@/lib/studio/knowledge-agent/answer";
import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { requireOwnStudioCommandLocation } from "@/lib/studio/paid-workspace";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { studioDb } from "@/lib/studio/studio-db";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { getKnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import { learningError, readConversationLearning, requestConversationLearning } from "@/lib/studio/knowledge-conversation-learning";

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

const ask = z.object({ requestId: z.string().uuid(), subjectId: z.string().uuid(), topicId: z.string().uuid().nullable().optional(), question: z.string().trim().min(1).max(2000), scope: knowledgeAnswerScope.default("subject"), discussionId: z.string().uuid().optional(), command: z.literal(true).optional() }).strict();
const setupRequest = /^\s*(?:please\s+)?(?:(?:set\s*up|setup)\b[\s\S]{0,40}\bsubject\b|subject\s+setup\b)|\bwhat\s+should\s+(?:this|the)\s+subject\s+track\b/i;
const learnProjectRequest = /^\s*(?:please\s+)?learn\s+(?:the\s+)?(?:project\s+overview|project)(?:\s+of\s+(.+?))?\W*$/i;
const projectFolder = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$/;
const bareSetup = /^\s*(?:please\s+)?(?:set\s*up\s+(?:this|the)\s+subject|subject\s+setup)\W*$/i;
export type SetupProposal = {
  status: "ready"; id: string; goal: string; lenses: string[]; reason: string;
  outline: Array<{ name: string; parentIndex: number | null }>;
};
export type SetupState = SetupProposal | { status: "queued" | "running" | "failed" };
export type KnowledgeAnswer = { status: "working" | "done" | "failed"; reply?: string | null; proposed?: number; firstUpdateId?: string | null; citations?: Array<{ id: string; text: string; path: string | null }> };

/** A question about a subject, answered by the Knowledge agent from approved Knowledge with citations. */
export async function askKnowledge(expectedLocationId: string, input: unknown) {
  return screenActionResult(async (): Promise<{ jobId: string; setup?: true; learn?: true } | { learningRequestId: string; what: string }> => {
    const command = ask.parse(input);
    const { locationId, access } = await scoped(expectedLocationId);
    if (!command.discussionId && command.command && setupRequest.test(command.question)) {
      return queueSubjectSetup(locationId, access, command.requestId, command.subjectId,
        bareSetup.test(command.question) ? null : command.question);
    }
    // Learning a project overview runs on the same agent, reading the allowed checkout and proposing cited takeaways.
    const learnProject = !command.discussionId && command.command && learnProjectRequest.exec(command.question);
    if (learnProject) {
      if (!canManageStudioAi(access)) throw new StudioCommandError("A Location owner or admin is required.", 403);
      const checkouts = (await getKnowledgeCheckoutState(locationId)).checkouts.map(checkout => checkout.path.replace(/\/+$/, "").split("/").pop() ?? "");
      const named = learnProject[1]?.trim().replace(/^["'`]|["'`]$/g, "");
      const project = named || (checkouts.length === 1 ? checkouts[0] : "");
      if (!project || !projectFolder.test(project) || (checkouts.length > 0 && !checkouts.includes(project))) {
        throw new StudioCommandError(checkouts.length ? `Say which folder: "learn the project overview of ${checkouts[0]}". Allowed folders: ${checkouts.join(", ")}.` : "No project folder is allowed on your Mac yet. Add one in Settings > Computer.", 409);
      }
      const started = await studioDb.call<{ outcome: "queued" | "unavailable"; jobId?: string }>("studio_start_knowledge_learn_project", {
        p_location: locationId, p_app: access.app, p_user: access.userId, p_request: command.requestId, p_subject: command.subjectId, p_project: project,
      });
      if (started.outcome !== "queued" || !started.jobId) throw new StudioCommandError("Your Mac is not ready to learn the project. Open Studio on the Mac and try again.", 409);
      return { jobId: started.jobId, learn: true };
    }
    // A message that asks to learn a thread or the focused topic starts the existing conversation-learning job.
    const thread = /^\s*learn\s+(?:from\s+)?(t3-thread:\/\/\S+)\s*$/i.exec(command.question) ?? /^\s*learn\b[\s\S]{0,30}?\bthread\b[\s:]*([\s\S]+?)\s*$/i.exec(command.question);
    const topic = /^\s*learn\b[\s\S]{0,20}?\b(this|the (?:selected|focused)) topic\b/i.test(command.question);
    if (!command.discussionId && command.command && (thread || topic)) {
      if (!canManageStudioAi(access)) throw new StudioCommandError("A Location owner or admin is required.", 403);
      const ref = thread?.[1].replace(/^["“'`]+|["”'`.]+$/g, "").trim();
      if (!ref && !command.topicId) throw new StudioCommandError("Focus a topic first, or name the thread to learn.", 400);
      try {
        await requestConversationLearning(access, command.subjectId, command.requestId, ref ? { ref, topicId: command.topicId ?? null } : { topic: command.topicId! });
      } catch (error) { throw new StudioCommandError(learningError(error), 409); }
      return { learningRequestId: command.requestId, what: ref ? `thread “${ref}”` : "this topic" };
    }
    const result = await studioDb.call<{ outcome: "queued" | "unavailable"; jobId?: string }>("studio_ask_knowledge", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_request: command.requestId, p_subject: command.subjectId,
      p_topic: command.scope === "topic" ? command.topicId ?? null : null, p_question: command.question, p_scope: command.scope, p_contract: 2, p_discussion: command.discussionId ?? null,
    });
    if (result.outcome !== "queued" || !result.jobId) throw new StudioCommandError("Ask AI is unavailable in this Location.", 409);
    return { jobId: result.jobId };
  });
}

export async function readKnowledgeConversation(expectedLocationId: string, subjectId: string, turnId?: string, discussionId?: string) {
  return screenActionResult(async (): Promise<KnowledgeAnswerTurn[]> => {
    const subject = z.string().uuid().parse(subjectId);
    const { locationId, access } = await scoped(expectedLocationId);
    return studioDb.call<KnowledgeAnswerTurn[]>("studio_read_knowledge_answers", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_subject: subject,
      p_turn: z.string().uuid().optional().parse(turnId) ?? null, p_discussion: z.string().uuid().optional().parse(discussionId) ?? null,
    });
  });
}

export async function readKnowledgeAnswer(expectedLocationId: string, input: unknown) {
  return screenActionResult(async (): Promise<KnowledgeAnswer> => {
    const command = z.object({ jobId: z.string().uuid() }).strict().parse(input);
    const { locationId, access } = await scoped(expectedLocationId);
    return studioDb.call<KnowledgeAnswer>("studio_read_knowledge_answer", { p_location: locationId, p_app: access.app, p_user: access.userId, p_job: command.jobId });
  });
}

export async function readKnowledgeLearning(expectedLocationId: string, input: unknown) {
  return screenActionResult(async () => {
    const command = z.object({ requestId: z.string().uuid() }).strict().parse(input);
    const { access } = await scoped(expectedLocationId);
    return (await readConversationLearning(access, [command.requestId])).get(command.requestId) ?? null;
  });
}

async function queueSubjectSetup(locationId: string, access: Awaited<ReturnType<typeof requireOwnStudioCommandLocation>>,
  requestId: string, subjectId: string, note: string | null) {
  if (!canManageStudioAi(access)) throw new StudioCommandError("A Location owner or admin is required.", 403);
  const started = await studioDb.call<{ outcome: "queued" | "unavailable"; jobId?: string }>("studio_start_knowledge_setup", {
    p_location: locationId, p_app: access.app, p_user: access.userId, p_request: requestId, p_subject: subjectId, p_note: note,
  });
  if (started.outcome !== "queued" || !started.jobId) throw new StudioCommandError("Ask AI setup is unavailable in this Location.", 409);
  return { jobId: started.jobId, setup: true as const };
}

export async function startKnowledgeSetup(expectedLocationId: string, input: unknown) {
  return screenActionResult(async () => {
    const command = z.object({
      requestId: z.string().uuid(), subjectId: z.string().uuid(), note: z.string().trim().max(2000).optional(),
    }).strict().parse(input);
    const { locationId, access } = await scoped(expectedLocationId);
    return queueSubjectSetup(locationId, access, command.requestId, command.subjectId, command.note || null);
  });
}

export async function decideKnowledgeSetupProposal(expectedLocationId: string, input: unknown) {
  return screenActionResult(async () => {
    const command = z.object({ requestId: z.string().uuid(), subjectId: z.string().uuid(), proposalId: z.string().uuid(), decision: z.enum(["keep", "skip"]) }).strict().parse(input);
    const { locationId, access } = await scoped(expectedLocationId);
    if (!canManageStudioAi(access)) throw new StudioCommandError("A Location owner or admin is required.", 403);
    return studioDb.call<{ proposalId: string; status: string }>("studio_decide_knowledge_setup", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_request: command.requestId, p_subject: command.subjectId, p_proposal: command.proposalId, p_decision: command.decision,
    });
  });
}
