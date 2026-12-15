import "server-only";
import { auth } from "@clerk/nextjs/server";
import { getStudioAccess } from "./access";
import { binPurgesAt, type BinKind, type BinListItem, type PurgePlanItem } from "./bin-policy";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { finishStudioBinPurge, type PurgeStore } from "./bin-purge";
import { createStudioR2Store, readStudioR2Config } from "./media-r2";
import { studioDb } from "./studio-db";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireMember(locationId: string) {
  const access = await getStudioAccess(locationId);
  if (!access || (await auth()).actor) throw new StudioCommandError("Deleting needs your own authorized account.", 403);
  return access;
}
const identity = (a: { locationId: string; app: string; userId: string }) => ({ p_location_id: a.locationId, p_actor_app: a.app, p_clerk_user_id: a.userId });

export async function moveToBin(locationId: string, kind: BinKind, id: string): Promise<boolean> {
  const access = await requireMember(locationId);
  if (!uuid.test(id)) throw new StudioCommandError("Invalid item.");
  return studioDb.call<boolean>("studio_bin_item", { ...identity(access), p_kind: kind, p_id: id });
}

export async function restoreFromBin(locationId: string, kind: BinKind, id: string): Promise<boolean> {
  const access = await requireMember(locationId);
  if (!uuid.test(id)) throw new StudioCommandError("Invalid item.");
  if (kind === "knowledge_subject") {
    try {
      return await studioDb.call<boolean>("studio_restore_knowledge_subject_bin", {
        p_location: access.locationId, p_app: access.app, p_user: access.userId, p_subject: id,
      });
    } catch (error) {
      if (error instanceof StudioDbError) {
        if (error.code === "42501") throw new StudioCommandError("Use your own Location admin account to restore a subject.");
        if (error.code === "23505") throw new StudioCommandError("An existing subject conflicts with this one. Check its name and Our business setting.");
        if (error.code === "KW010") throw new StudioCommandError("A privacy erasure affects this subject. Ask your Studio administrator to review it.");
        if (error.code === "23503") throw new StudioCommandError("A linked record is unavailable. Studio kept the subject in the Bin.");
      }
      throw error;
    }
  }
  try { return await studioDb.call<boolean>("studio_restore_bin_item", { ...identity(access), p_kind: kind, p_id: id }); }
  catch (error) {
    if (error instanceof StudioDbError && error.code === "BN002") throw new StudioCommandError("Restore the piece this video belongs to first.");
    if (error instanceof StudioDbError && error.code === "BN003") throw new StudioCommandError("Permanent deletion has already started for this item.");
    throw error;
  }
}

export async function listBin(locationId: string): Promise<BinListItem[] | null> {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  type BinRow = Omit<BinListItem, "purgesAt">;
  const [rows, subjects] = await Promise.all([
    studioDb.call<BinRow[]>("studio_list_bin", identity(access)),
    access.role === "ADMIN" && !(await auth()).actor ? studioDb.call<BinRow[]>("studio_list_knowledge_subject_bin", {
      p_location: access.locationId, p_app: access.app, p_user: access.userId,
    }) : [],
  ]);
  return [...rows, ...subjects].sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt))
    .map(r => ({ ...r, purgesAt: binPurgesAt(r.deletedAt) }));
}

export function requireBinPurgeStore() {
  const config = readStudioR2Config();
  if (!config) throw new StudioCommandError("Media storage is unavailable. Try again later.");
  return createStudioR2Store(config);
}

export async function purgeClaimedBinItem(item: PurgePlanItem, store: PurgeStore): Promise<void> {
  try {
    if (!await finishStudioBinPurge(item, { db: studioDb, store })) throw new Error("The purge did not finalize.");
  } catch (error) {
    console.error("[studio-bin] Permanent deletion needs a retry", { kind: item.kind, id: item.id, code: error instanceof StudioDbError ? error.code : undefined });
    throw new StudioCommandError("Permanent deletion started but could not finish. You can retry from the Bin.");
  }
}

export async function deleteFromBinForever(locationId: string, kind: BinKind, id: string): Promise<boolean> {
  const access = await requireMember(locationId);
  if (!uuid.test(id)) throw new StudioCommandError("Invalid item.");
  const store = requireBinPurgeStore();
  const item = await studioDb.call<PurgePlanItem | null>("studio_bin_item_plan", { ...identity(access), p_kind: kind, p_id: id });
  if (!item) return false;
  await purgeClaimedBinItem(item, store);
  return true;
}
