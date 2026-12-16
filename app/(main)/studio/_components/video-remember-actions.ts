"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { StudioCommandError } from "@/lib/studio/command-error";
import { StudioDbError } from "@/lib/studio/db";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { requireOwnStudioCommandLocation } from "@/lib/studio/paid-workspace";
import { resolveTenantContext } from "@/lib/auth/tenant-context";
import { studioDb } from "@/lib/studio/studio-db";
import type { VideoSynthesisConcept } from "@/lib/studio/video-synthesis";

const selection = z.strictObject({
  sourceId: z.string().uuid(), outlineId: z.string().uuid(), synthesisId: z.string().uuid(),
  index: z.number().int().min(0).max(7), destinationId: z.string().uuid(),
});
const confirmation = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/), requestId: z.string().uuid(),
});

export type VideoRememberSelection = z.infer<typeof selection>;
export type VideoRememberPreview = {
  token: string;
  path: string;
  concept: VideoSynthesisConcept;
  evidence: Array<{ ref: string; title: string; citation: { quote: string; type: "speech" | "ocr" | "text"; start_sec?: number; end_sec?: number } }>;
};
export type VideoRememberResult = { receiptId: string; subjectId: string; path: string; state: "pending" | "applied" | "dismissed"; undone: boolean };

async function submit<T>(locationId: string, input: VideoRememberSelection, confirm?: z.infer<typeof confirmation>) {
  const active = await resolveTenantContext();
  if (!active?.locationId) throw new StudioCommandError("Select a Location you can access.", 403);
  if (active.locationId !== locationId) throw new StudioCommandError("The selected workspace changed. Reload this page.", 409);
  const access = await requireOwnStudioCommandLocation(active.locationId);
  const picked = selection.safeParse(input);
  const approved = confirmation.optional().safeParse(confirm);
  if (!picked.success || !approved.success) throw new StudioCommandError("Choose a saved concept and preview its destination.");
  const { sourceId, outlineId, synthesisId, index, destinationId } = picked.data;
  try {
    return await studioDb.call<T>("studio_remember_video_concept", {
      p_location: access.locationId, p_app: access.app, p_actor: access.userId,
      p_source: sourceId, p_outline: outlineId, p_synthesis: synthesisId, p_index: index, p_destination: destinationId,
      p_preview: approved.data?.token ?? null, p_request: approved.data?.requestId ?? null,
    });
  } catch (error) {
    if (error instanceof StudioDbError) {
      switch (error.code) {
        case "P0002": case "42501":
          throw new StudioCommandError("This video, concept or destination is unavailable for Knowledge.", 404);
        case "40001": case "23505":
          throw new StudioCommandError("The saved video read or destination changed. Reload the page and preview it again.", 409);
        case "22023":
          throw new StudioCommandError("Studio could not prepare this concept and all its evidence for Review.", 400);
        case "55P03": case "40P01":
          throw new StudioCommandError("Knowledge is busy. Try again to check the same request.", 503);
        case "KW002":
          throw new StudioCommandError("Knowledge Review is unavailable.", 409);
      }
    }
    throw error;
  }
}

export async function previewVideoConcept(locationId: string, input: VideoRememberSelection) {
  return screenActionResult(() => submit<VideoRememberPreview>(locationId, input));
}

export async function rememberVideoConcept(locationId: string, input: VideoRememberSelection, confirm: z.infer<typeof confirmation>) {
  return screenActionResult(async () => {
    const checked = confirmation.safeParse(confirm);
    if (!checked.success) throw new StudioCommandError("Preview the concept before sending it to Review.");
    const saved = await submit<VideoRememberResult>(locationId, input, checked.data);
    revalidatePath("/studio/knowledge", "layout");
    return saved;
  });
}
