import "server-only";
import { auth } from "@clerk/nextjs/server";
import { resolveTenantContext } from "@/lib/auth/tenant-context";
import db from "@/lib/db";
import { getBusinessDetails } from "@/lib/business-profile/service";
import { getWebsiteSettings } from "./settings-service";
import { draftSchema, initialBrandDraft, type DraftScope } from "./brand-draft";
import { readDraft, writeDraft } from "./brand-draft-store";

// Never pass a browser-supplied selection to resolveTenantContext. An admin may have several businesses.
export async function brandDraftScope(): Promise<DraftScope | null> {
  const [context, session] = await Promise.all([resolveTenantContext(), auth()]);
  if (!context?.locationId || !session.userId || session.actor) return null;
  const { location, user, status, role } = context.resolution;
  if (status !== "authorized" || role !== "ADMIN" || !user || user.clerkId !== session.userId ||
      location?.id !== context.locationId || location.authRealm !== context.app || location.access !== "member") return null;
  return { app: context.app, locationId: context.locationId, userId: user.id };
}

export async function openBrandDraft(locationId: string) {
  const scope = await brandDraftScope();
  if (!scope || scope.locationId !== locationId) return null;
  const saved = await readDraft(db, scope);
  if (saved === undefined) return null;
  if (saved) return { scope, ...saved };
  const [business, website] = await Promise.all([getBusinessDetails(locationId), getWebsiteSettings(locationId)]);
  return { scope, version: 0, draft: initialBrandDraft(business, website?.payload) };
}

export async function saveBrandDraft(expected: DraftScope, version: number, input: unknown) {
  const scope = await brandDraftScope();
  if (!scope || scope.locationId !== expected?.locationId || scope.app !== expected.app || scope.userId !== expected.userId) {
    return { error: "Your account, business or access changed. Reopen the draft." };
  }
  if (!Number.isSafeInteger(version) || version < 0) return { error: "Reopen the saved draft." };
  const result = draftSchema.safeParse(input);
  if (!result.success) return { error: "Check the draft fields and try again." };
  return db.$transaction(tx => writeDraft(tx, scope, version, result.data));
}
