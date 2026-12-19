"use server";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { revalidatePath } from "next/cache";
import db from "@/lib/db";
import { getSubstoLocationActor } from "@/lib/locations/substo-locations";
import { saveWebsiteSettings } from "@/lib/substo-sites/service";
export type WebsiteFormState = { error?: string; message?: string };
export async function saveSubstoWebsiteAction(_previous: WebsiteFormState, formData: FormData): Promise<WebsiteFormState> {
  await assertCrmActionAllowed("settings/website/actions.ts", "saveSubstoWebsiteAction");
  const actor = await getSubstoLocationActor();
  if (actor?.role !== "ADMIN") return { error: "Brand admin access is required." };
  if (formData.get("locationId") !== actor.locationId) return { error: "The active brand changed. Reload Website settings and try again." };
  const location = await db.location.findUniqueOrThrow({ where: { id: actor.locationId }, select: { isPlatformMaster: true, websiteSlug: true, websitePublished: true } });
  if (formData.get("published") === "on" && !location.isPlatformMaster && !location.websitePublished) {
    const domain = await db.publicSiteDomain.findFirst({ where: { locationId: actor.locationId, role: "CANONICAL", status: "ACTIVE" }, select: { id: true } });
    if (!domain) return { error: "Activate a verified domain before publishing." };
  }
  const result = await saveWebsiteSettings(db, actor, {
    slug: location.websiteSlug, published: formData.get("published") === "on",
  });
  revalidatePath("/settings/website");
  revalidatePath("/settings/website/domains");
  revalidatePath("/admin/content/pages");
  revalidatePath("/admin/content/posts");
  return result;
}
