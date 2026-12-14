"use server";

import { z } from "zod";
import { requireOwnStudioCommandLocation } from "@/lib/studio/paid-workspace";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { learningError, readConversationLearning, requestConversationLearning, requestProjectTopic, readProjectTopicStatus } from "@/lib/studio/knowledge-conversation-learning";

const uuid = z.string().uuid();

export async function learnTopic(locationId: string, subjectId: string, topicId: string, requestId: string, projectSourceId?: string) {
  try {
    const access = await requireOwnStudioCommandLocation(locationId);
    if (!canManageStudioAi(access)) return { error: "A Location owner or admin is required." };
    if (projectSourceId) {
      const result = await requestProjectTopic(access, uuid.parse(subjectId), uuid.parse(topicId), uuid.parse(requestId), uuid.parse(projectSourceId));
      if (result.outcome === "local_only") return { error: "Update the Studio companion on the registered Mac to learn this local-only topic." };
      if (result.outcome === "busy") return { error: "This project topic is already running." };
      if (result.outcome !== "queued") return { error: "The saved project scope or its paired Mac is unavailable. Check Learn project overview." };
      return { error: null };
    }
    await requestConversationLearning(access, uuid.parse(subjectId), uuid.parse(requestId), { topic: uuid.parse(topicId) });
    return { error: null };
  } catch (error) {
    return { error: learningError(error) };
  }
}

export async function learnTopicStatus(locationId: string, requestId: string, projectSourceId?: string) {
  const access = await requireOwnStudioCommandLocation(locationId);
  if (projectSourceId) return readProjectTopicStatus(access, uuid.parse(requestId));
  return (await readConversationLearning(access, [uuid.parse(requestId)])).get(requestId) ?? null;
}
