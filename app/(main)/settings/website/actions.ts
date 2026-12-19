"use server";

import { revalidatePath } from "next/cache";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import db from "@/lib/db";
import { findCanonicalDomain, lockWebsiteLocation } from "@/lib/public-site-domains/service";
import { saveWebsiteSettings } from "@/lib/substo-sites/service";

export type WebsiteFormState = { error?: string; message?: string };

export async function saveWebsitePublicationAction(_previous: WebsiteFormState, formData: FormData): Promise<WebsiteFormState> {
  await assertCrmActionAllowed("settings/website/actions.ts", "saveWebsitePublicationAction");
  const { location, user, role } = await resolveActiveLocation();
  if (!location || !user || role !== "ADMIN") return { error: "Location admin access is required." };
  if (formData.get("locationId") !== location.id) return { error: "The active Location changed. Reload Website settings and try again." };
  const published = formData.get("published");
  if (published !== "true" && published !== "false") return { error: "Choose Publish website or Unpublish website." };

  const result = await db.$transaction(async (tx) => {
    await lockWebsiteLocation(tx, location.id);
    if (published === "true" && !location.isPlatformMaster && !await findCanonicalDomain(location.id, tx)) {
      return { error: "Activate a verified primary domain before publishing." };
    }
    if (location.authRealm === "substo") {
      return saveWebsiteSettings(tx, { userId: user.id, locationId: location.id, role }, {
        slug: location.websiteSlug, published: published === "true",
      });
    }
    const platformAccess = location.access === "platform" && user.platformRole === "PLATFORM_ADMIN";
    const updated = await tx.location.updateMany({
      where: {
        id: location.id, authRealm: "estio",
        ...(!platformAccess && {
          users: { some: { id: user.id, authRealm: "estio" } },
          userRoles: { some: { userId: user.id, role: "ADMIN" } },
        }),
      },
      data: { websitePublished: published === "true" },
    });
    if (updated.count !== 1) return { error: "Location admin access is required." };
    return { message: published === "true" ? "Website published." : "Website unpublished." };
  });
  if (result.error) return result;
  revalidatePath("/settings/website");
  revalidatePath("/settings/website/domains");
  revalidatePath("/admin/content/pages");
  revalidatePath("/admin/content/posts");
  return result;
}
