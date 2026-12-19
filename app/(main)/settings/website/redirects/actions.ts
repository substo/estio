"use server";

import { revalidatePath } from "next/cache";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import db from "@/lib/db";
import { RedirectValidationError } from "@/lib/website-redirects/policy";
import { mutateWebsiteRedirect } from "@/lib/website-redirects/service";

export type RedirectActionState = { error?: string; saved?: boolean };

export async function manageWebsiteRedirectAction(_previous: RedirectActionState, form: FormData): Promise<RedirectActionState> {
  await assertCrmActionAllowed("settings/website/redirects/actions.ts", "manageWebsiteRedirectAction");
  const { location, user, role } = await resolveActiveLocation();
  if (!location || !user || role !== "ADMIN") return { error: "Location admin access is required." };
  if (form.get("locationId") !== location.id) return { error: "The active Location changed. Reload Website settings and try again." };

  const kind = form.get("kind");
  const id = form.get("id");
  if (id !== null && (typeof id !== "string" || !id.trim())) {
    return { error: "Check the redirect fields and try again." };
  }
  const source = form.get("source");
  const destination = form.get("destination");
  const status = form.get("status");
  const enabled = form.get("enabled");
  const actor = {
    locationId: location.id, realm: location.authRealm, userId: user.id,
    platformAccess: location.access === "platform" && user.platformRole === "PLATFORM_ADMIN",
  };
  try {
    if (kind === "save" && typeof source === "string" && typeof destination === "string" && (status === "301" || status === "302")) {
      await db.$transaction(tx => mutateWebsiteRedirect(tx, actor, {
        kind, id: id ?? undefined,
        rule: { source, destination, status: Number(status), enabled: form.get("enabled") === "on" },
      }));
    } else if (kind === "set-enabled" && typeof id === "string" && id && (enabled === "true" || enabled === "false")) {
      await db.$transaction(tx => mutateWebsiteRedirect(tx, actor, { kind, id, enabled: enabled === "true" }));
    } else if (kind === "delete" && typeof id === "string" && id) {
      await db.$transaction(tx => mutateWebsiteRedirect(tx, actor, { kind, id }));
    } else {
      return { error: "Check the redirect fields and try again." };
    }
  } catch (error) {
    if (error instanceof RedirectValidationError) return { error: error.message };
    if (typeof error === "object" && error && "code" in error && error.code === "P2002") return { error: "A redirect already uses this source." };
    console.error("[website-redirects] save failed", error);
    return { error: "Could not save this change. Try again." };
  }
  revalidatePath("/settings/website/redirects");
  return { saved: true };
}
