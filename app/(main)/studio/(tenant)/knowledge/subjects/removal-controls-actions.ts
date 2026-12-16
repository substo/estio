"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { isKnowledgeId } from "@/lib/studio/knowledge-policy";

type TopicImpact = { name: string; parentId: string; blocked: boolean; stamp: string };
type LibraryLinkImpact = { name: string; linked: boolean; canRelink: boolean; citations: number; jobs: number; stamp: string };
type Result<T> = { impact?: T; ok?: boolean; error?: string };

async function run<T>(
  kind: "topic" | "library", locationId: string, subjectId: string, id: string, stamp?: string, link = false,
): Promise<Result<T>> {
  if (!isKnowledgeId(subjectId) || !isKnowledgeId(id)) return { error: "This item is unavailable." };
  if (stamp !== undefined && !/^[a-f0-9]{64}$/.test(stamp)) return { error: "Open a fresh preview." };
  const [{ getStudioAccess }, { studioDb }, { StudioDbError }] = await Promise.all([
    import("@/lib/studio/access"), import("@/lib/studio/studio-db"), import("@/lib/studio/db"),
  ]);
  try {
    const [access, session] = await Promise.all([getStudioAccess(locationId), auth()]);
    if (!access || access.role !== "ADMIN" || session.actor) return { error: "Use your own Location admin account." };
    const topic = kind === "topic";
    const args = { p_location: access.locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId,
      [topic ? "p_topic" : "p_source"]: id };
    if (stamp === undefined) {
      const impact = await studioDb.call<T | null>(topic ? "studio_preview_knowledge_empty_topic" : "studio_preview_knowledge_library_link", args);
      return impact ? { impact } : { error: "This item is unavailable." };
    }
    const result = await studioDb.call<{ outcome: string; impact?: T }>(topic ? "studio_remove_knowledge_empty_topic" : "studio_change_knowledge_library_link",
      { ...args, p_stamp: stamp, ...(topic ? {} : { p_link: link }) });
    if (result.outcome === "ok") {
      revalidatePath("/studio/knowledge", "layout");
      if (!topic) revalidatePath("/studio/library/[recordId]", "page");
      return { ok: true, impact: result.impact };
    }
    if (result.outcome === "stale") return { impact: result.impact, error: "The impact changed. Review it again before you confirm." };
    if (result.outcome === "blocked") return { impact: result.impact };
    return { error: "This item is unavailable." };
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "42501") return { error: "Use your own Location admin account." };
    return { error: "Studio could not confirm this change. Open a fresh preview and try again." };
  }
}

export async function checkEmptyTopic(locationId: string, subjectId: string, topicId: string) {
  return run<TopicImpact>("topic", locationId, subjectId, topicId);
}

export async function removeEmptyTopic(locationId: string, subjectId: string, topicId: string, stamp: string) {
  if (typeof stamp !== "string") return { error: "Open a fresh preview." };
  return run<TopicImpact>("topic", locationId, subjectId, topicId, stamp);
}

export async function checkLibraryLink(locationId: string, subjectId: string, sourceId: string) {
  return run<LibraryLinkImpact>("library", locationId, subjectId, sourceId);
}

export async function changeLibraryLink(locationId: string, subjectId: string, sourceId: string, stamp: string, link: boolean) {
  if (typeof stamp !== "string" || typeof link !== "boolean") return { error: "Open a fresh preview." };
  return run<LibraryLinkImpact>("library", locationId, subjectId, sourceId, stamp, link);
}
