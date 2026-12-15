"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import type { PurgePlanItem } from "@/lib/studio/bin-policy";
import { isKnowledgeId } from "@/lib/studio/knowledge-policy";
import type { SubjectBinAction, SubjectBinPreview, SubjectBinResult } from "./subject-bin-policy";

async function run(locationId: string, subjectId: string, action: SubjectBinAction, stamp?: string): Promise<SubjectBinResult> {
  if (!isKnowledgeId(subjectId) || !["bin", "forever", "bin_forever"].includes(action)) {
    return { error: "Subject unavailable." };
  }
  const [{ getStudioAccess }, { studioDb }, { StudioDbError }] = await Promise.all([
    import("@/lib/studio/access"), import("@/lib/studio/studio-db"), import("@/lib/studio/db"),
  ]);
  try {
    const [access, session] = await Promise.all([getStudioAccess(locationId), auth()]);
    if (!access || access.role !== "ADMIN" || session.actor) {
      return { error: "Use your own Location admin account to remove a subject." };
    }
    const args = { p_location: access.locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId, p_action: action };
    if (stamp === undefined) {
      const preview = await studioDb.call<SubjectBinPreview | null>("studio_preview_knowledge_subject_bin", args);
      return preview ? { preview } : { error: "Subject unavailable." };
    }
    if (!/^[0-9a-f]{64}$/.test(stamp)) return { error: "Open a new removal preview." };
    const media = action === "bin" ? null : await import("@/lib/studio/media-r2");
    const config = media?.readStudioR2Config();
    const result = await studioDb.call<{ outcome: string; preview?: SubjectBinPreview; plan?: PurgePlanItem }>("studio_change_knowledge_subject_bin", {
      ...args, p_stamp: stamp, p_bucket: config?.bucket ?? null,
    });
    if (result.outcome === "purge") {
      revalidatePath("/studio", "layout");
      try {
        if (!result.plan || !config || !media) throw new Error("Missing subject purge plan.");
        const { purgeClaimedBinItem } = await import("@/lib/studio/bin");
        await purgeClaimedBinItem(result.plan, media.createStudioR2Store(config));
      } catch {
        return { purgePending: true, error: "Permanent deletion started. Retry it from the Studio Bin." };
      }
    }
    if (result.outcome === "ok" || result.outcome === "purge") {
      revalidatePath("/studio", "layout");
      return { ok: true };
    }
    if (result.outcome === "stale") return { error: "The impact changed. Review it again before you confirm.", preview: result.preview };
    if (result.outcome === "blocked") return { preview: result.preview };
    return { error: "Subject unavailable." };
  } catch (error) {
    if (error instanceof StudioDbError) {
      if (error.code === "BN004") return { error: "Studio cannot reach the attachment’s storage bucket. Ask your Studio administrator to check storage settings." };
      if (error.code === "BN005") return { error: "A file still has a registered reference. Ask your Studio administrator to check the file before you retry." };
      if (error.code === "42501") return { error: "Use your own Location admin account to remove a subject." };
      if (["55P03", "40001", "40P01"].includes(error.code ?? "")) {
        return { error: "Knowledge changed during this request. Refresh the preview and try again." };
      }
    }
    return { error: "Studio could not process this request. Refresh the preview and try again." };
  }
}

export async function previewSubjectBin(locationId: string, subjectId: string, action: SubjectBinAction) {
  return run(locationId, subjectId, action);
}

export async function applySubjectBin(locationId: string, subjectId: string, action: SubjectBinAction, stamp: string) {
  if (typeof stamp !== "string") return { error: "Open a new removal preview." };
  return run(locationId, subjectId, action, stamp);
}
