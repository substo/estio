"use server";
import { revalidatePath } from "next/cache";
import { readBinKind } from "@/lib/studio/bin-policy";
import { StudioCommandError } from "@/lib/studio/command-error";

type Result = { ok: true } | { ok: false; error: string };

type Action = "moveToBin" | "restoreFromBin" | "deleteFromBinForever";

async function run(locationId: string, kind: unknown, id: string, action: Action, missing: string): Promise<Result> {
  const k = readBinKind(kind);
  if (!k) return { ok: false, error: "Invalid item." };
  if ((k === "knowledge_source" || k === "knowledge_paste" || k === "knowledge_subject") && action !== "restoreFromBin") {
    return { ok: false, error: "Open the item’s removal controls to review the impact first." };
  }
  // A Library item is deleted through its preview, which says what goes with it.
  if (k === "library" && action === "moveToBin") return { ok: false, error: "Delete Library items from their menu, which shows what goes with them." };
  try {
    if (!await (await import("@/lib/studio/bin"))[action](locationId, k, id)) return { ok: false, error: missing };
  } catch (error) {
    if (action === "deleteFromBinForever") revalidatePath("/studio", "layout");
    return { ok: false, error: error instanceof StudioCommandError ? error.message : "Studio could not do that. Try again." };
  }
  revalidatePath("/studio", "layout");
  return { ok: true };
}

export async function binItemAction(locationId: string, kind: string, id: string): Promise<Result> { return run(locationId, kind, id, "moveToBin", "That item is already gone or in the bin."); }
export async function restoreItemAction(locationId: string, kind: string, id: string): Promise<Result> { return run(locationId, kind, id, "restoreFromBin", "That item is no longer in the bin."); }

export async function deleteFromBinForeverAction(locationId: string, kind: string, id: string): Promise<Result> { return run(locationId, kind, id, "deleteFromBinForever", "That item is no longer in the Bin."); }
