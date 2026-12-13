"use server";

import { revalidatePath } from "next/cache";
import { StudioCommandError } from "@/lib/studio/command-error";
import type { LibraryCascade, LibraryDeleteChoice } from "@/lib/studio/library-delete-policy";

type Failure = { ok: false; error: string; cascade?: LibraryCascade };
const fail = (error: unknown): Failure => ({ ok: false, error: error instanceof StudioCommandError ? error.message : "Studio could not do that. Try again." });

/** What deleting this item would take with it. Read-only. */
export async function previewLibraryDeleteAction(locationId: string, recordId: string): Promise<{ ok: true; cascade: LibraryCascade } | Failure> {
  try {
    const cascade = await (await import("@/lib/studio/library-delete")).previewLibraryDelete(locationId, recordId);
    return cascade ? { ok: true, cascade } : { ok: false, error: "That item is already gone or in the Bin." };
  } catch (error) { return fail(error); }
}

export async function deleteLibraryItemAction(locationId: string, recordId: string, choice: LibraryDeleteChoice, impactVersion: string, forever = false): Promise<{ ok: true } | Failure> {
  try {
    const result = await (await import("@/lib/studio/library-delete")).deleteLibraryItem(locationId, recordId, {
      keepScripts: Array.isArray(choice?.keepScripts) ? choice.keepScripts.filter(id => typeof id === "string").slice(0, 100) : [],
      keepKnowledge: choice?.keepKnowledge !== false,
    }, impactVersion, forever === true);
    if (result.outcome === "stale") return { ok: false, error: "The impact changed. Review it and confirm again.", cascade: result.preview };
    if (result.outcome !== "ok") return { ok: false, error: "That item is already gone or in the Bin." };
  } catch (error) {
    if (forever === true) revalidatePath("/studio", "layout");
    return fail(error);
  }
  revalidatePath("/studio", "layout");
  return { ok: true };
}

export async function archiveLibraryItemAction(locationId: string, recordId: string, archived: boolean): Promise<{ ok: true } | Failure> {
  try { await (await import("@/lib/studio/library-delete")).setLibraryArchived(locationId, recordId, archived === true); }
  catch (error) { return fail(error); }
  revalidatePath("/studio", "layout");
  return { ok: true };
}
