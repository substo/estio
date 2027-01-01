"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseLocationRole } from "@/lib/locations/location-policy";
import {
  changeMemberRole,
  inviteToLocation,
  removeMember,
  renameLocation,
  revokeLocationInvitation,
  type TeamResult,
} from "@/lib/locations/location-service";
import { getSubstoLocationActor, substoLocationDeps } from "@/lib/locations/substo-locations";

export type LocationFormState = { error?: string; message?: string };

const toState = (result: TeamResult): LocationFormState => (result.ok ? { message: result.message } : { error: result.error });

/** Role changes commit once for CRM and Studio. A concurrent change can require a refresh. */
async function saveTeamChange(change: () => Promise<TeamResult>): Promise<TeamResult> {
  try { return await change(); }
  catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "P2034")) throw error;
    return { ok: false, error: "Team access changed. Refresh and try again." };
  }
}

/** Bind to the rendered tenant and recheck current membership/role on every submission. */
async function requireActor(formData: FormData) {
  const locationId = formData.get("locationId");
  if (typeof locationId !== "string" || !locationId) redirect("/studio/select?error=access");
  const actor = await getSubstoLocationActor(locationId);
  if (!actor) redirect("/studio/select?choose=1");
  return actor;
}

export async function inviteLocationMemberAction(_previous: LocationFormState, formData: FormData): Promise<LocationFormState> {
  const actor = await requireActor(formData);
  const role = parseLocationRole(formData.get("role"));
  if (!role) return { error: "Choose a role." };
  try {
    const result = await inviteToLocation(substoLocationDeps(), actor, { email: formData.get("email"), role });
    revalidatePath("/settings/team");
    return toState(result);
  } catch {
    return { error: "Could not save this invitation. Check the brand name and team access." };
  }
}

export async function revokeLocationInvitationAction(formData: FormData) {
  const actor = await requireActor(formData);
  await revokeLocationInvitation(substoLocationDeps(), actor, String(formData.get("invitationId") || ""));
  revalidatePath("/settings/team");
}

export async function changeLocationMemberRoleAction(_previous: LocationFormState, formData: FormData): Promise<LocationFormState> {
  const actor = await requireActor(formData);
  const role = parseLocationRole(formData.get("role"));
  if (!role) return { error: "Choose a role." };
  const result = await saveTeamChange(() => changeMemberRole(substoLocationDeps(), actor, String(formData.get("userId") || ""), role));
  revalidatePath("/settings/team");
  return toState(result);
}

export async function removeLocationMemberAction(_previous: LocationFormState, formData: FormData): Promise<LocationFormState> {
  const actor = await requireActor(formData);
  const targetUserId = String(formData.get("userId") || "");
  const result = await saveTeamChange(() => removeMember(substoLocationDeps(), actor, targetUserId));
  if (result.ok && targetUserId === actor.userId) redirect("/studio/select?choose=1");
  revalidatePath("/settings/team");
  return toState(result);
}

export async function renameLocationAction(_previous: LocationFormState, formData: FormData): Promise<LocationFormState> {
  const actor = await requireActor(formData);
  const result = await renameLocation(substoLocationDeps(), actor, formData.get("name"));
  revalidatePath("/settings", "layout");
  revalidatePath("/studio", "layout");
  return toState(result);
}
