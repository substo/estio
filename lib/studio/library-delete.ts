import "server-only";
import { purgeClaimedBinItem, requireBinPurgeStore } from "./bin";
import type { PurgePlanItem } from "./bin-policy";
import { auth } from "@clerk/nextjs/server";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { getStudioLibraryRecord, saveStudioLibraryRecord } from "./library";
import type { LibraryCascade } from "./library-delete-policy";
import { toDeleteArguments, type LibraryDeleteChoice } from "./library-delete-policy";
import { studioDb } from "./studio-db";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireMember(locationId: string, recordId: string) {
  const access = await getStudioAccess(locationId);
  if (!access || (await auth()).actor) throw new StudioCommandError("Deleting needs your own authorized account.", 403);
  if (!uuid.test(recordId)) throw new StudioCommandError("Invalid item.");
  return access;
}
const identity = (a: { locationId: string; app: string; userId: string }) => ({ p_location_id: a.locationId, p_actor_app: a.app, p_clerk_user_id: a.userId });

export async function previewLibraryDelete(locationId: string, recordId: string): Promise<LibraryCascade | null> {
  const access = await requireMember(locationId, recordId);
  return studioDb.call<LibraryCascade | null>("studio_library_delete_preview", { ...identity(access), p_id: recordId });
}

/** Moves the item (and the scripts the user did not keep) to the Bin. The cascade is recomputed on the server; the browser only says what to keep. */
export async function deleteLibraryItem(locationId: string, recordId: string, choice: LibraryDeleteChoice, forever = false): Promise<boolean> {
  const access = await requireMember(locationId, recordId);
  const preview = await studioDb.call<LibraryCascade | null>("studio_library_delete_preview", { ...identity(access), p_id: recordId });
  if (!preview) return false;
  const keep = toDeleteArguments(preview, choice);
  try {
    const args = { ...identity(access), p_id: recordId, p_keep_scripts: keep.keepScripts, p_keep_knowledge: keep.keepKnowledge };
    if (!forever) return await studioDb.call<boolean>("studio_library_delete", args);
    const store = requireBinPurgeStore();
    const item = await studioDb.call<PurgePlanItem | null>("studio_library_begin_delete_forever", args);
    if (!item) return false;
    await purgeClaimedBinItem(item, store);
    return true;
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "LB001") throw new StudioCommandError("This source is still being processed. Stop or wait for it to finish, then delete it.");
    throw error;
  }
}

/** Archive hides the item from the default Library view and keeps everything. It uses the existing, version-checked record save. */
export async function setLibraryArchived(locationId: string, recordId: string, archived: boolean): Promise<void> {
  await requireMember(locationId, recordId);
  const found = await getStudioLibraryRecord(locationId, recordId);
  if (!found) throw new StudioCommandError("That item is no longer in the Library.", 404);
  if (found.record.archived === archived) return;
  try {
    await saveStudioLibraryRecord(locationId, recordId, { kind: found.record.kind, title: found.record.title, payload: { archived } }, found.record.version);
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "40001") throw new StudioCommandError("This item changed in another tab. Reload and try again.", 409);
    throw error;
  }
}
