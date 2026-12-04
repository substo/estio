"use server";

import { z } from "zod";
import { requireOwnStudioCommandLocation } from "@/lib/studio/paid-workspace";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { learningError, readConversationLearning, requestConversationLearning } from "@/lib/studio/knowledge-conversation-learning";

const uuid = z.string().uuid();

export async function learnTopic(locationId: string, subjectId: string, topicId: string, requestId: string) {
  try {
    const access = await requireOwnStudioCommandLocation(locationId);
    if (!canManageStudioAi(access)) return { error: "A Location owner or admin is required." };
    await requestConversationLearning(access, uuid.parse(subjectId), uuid.parse(requestId), { topic: uuid.parse(topicId) });
    return { error: null };
  } catch (error) {
    return { error: learningError(error) };
  }
}

export async function learnTopicStatus(locationId: string, requestId: string) {
  const access = await requireOwnStudioCommandLocation(locationId);
  return (await readConversationLearning(access, [uuid.parse(requestId)])).get(requestId) ?? null;
}
