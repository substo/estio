"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { knowledgeWebsiteContext } from "@/lib/studio/knowledge-website";
import { StudioDbError } from "@/lib/studio/db";
import { studioDb } from "@/lib/studio/studio-db";
import type { PublicationPreview, PublicationState } from "@/lib/website/knowledge-publication-policy";

const id = z.string().uuid();
const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("search"), query: z.string().trim().max(120) }),
  z.object({ action: z.literal("preview"), slug: z.string().trim().min(1).max(63), title: z.string().trim().min(1).max(120),
    selection: z.array(z.object({ statementId: id, evidenceId: id, revision: z.number().int().positive().safe() })).min(1).max(10) }),
  z.object({ action: z.literal("approve"), token: id }),
  z.object({ action: z.literal("withdraw"), generation: id }),
]);
type Reply = { error: string } | { preview: PublicationPreview } | { state: PublicationState } | { success: true };

export async function knowledgeWebsiteAction(locationId: string, subjectId: string, data: unknown): Promise<Reply> {
  const parsed = commandSchema.safeParse(data);
  if (!parsed.success || typeof locationId !== "string" || typeof subjectId !== "string") {
    return { error: "Check the page details and select one to ten statements." };
  }
  const input = parsed.data;
  try {
    const context = await knowledgeWebsiteContext(locationId, subjectId);
    if (!context) return { error: "Website and Knowledge admin access is required for this location." };
    if (input.action === "search") {
      const state = await studioDb.call<PublicationState | null>("studio_read_knowledge_website", { ...context, p_query: input.query });
      return state ? { state } : { error: "This subject is unavailable." };
    }
    if (input.action === "preview") {
      if (input.slug.toLowerCase() === "dearbuild") return { error: "This website address is reserved. Choose another page slug." };
      const preview = await studioDb.call<PublicationPreview>("studio_preview_knowledge_website", {
        ...context, p_slug: input.slug, p_title: input.title, p_selection: input.selection,
      });
      return { preview };
    }
    if (input.action === "approve") {
      await studioDb.call("studio_approve_knowledge_website", { ...context, p_token: input.token });
    } else {
      await studioDb.call("studio_withdraw_knowledge_website", { ...context, p_generation: input.generation });
    }
    revalidatePath("/admin/content/pages");
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/publication`);
    return { success: true };
  } catch (error) {
    const code = error instanceof StudioDbError ? error.code : undefined;
    if (code === "23505") return { error: "A Website page or draft already uses this slug." };
    if (code === "40001") return { error: "The preview, evidence, address or access changed. Refresh and review a new preview." };
    if (code === "42501") return { error: "Website and Knowledge admin access is required for this location." };
    if (code === "P0002") return { error: "Set an active Website address before publishing." };
    if (code === "22023") return { error: "Check the title, use an available page slug and select distinct statements." };
    if (code === "55P03" || code === "40P01") return { error: "Another change is in progress. Try again." };
    return { error: "Publication is temporarily unavailable." };
  }
}
