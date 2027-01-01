"use server";

import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import type { DraftScope } from "@/lib/website/brand-draft";
import { saveBrandDraft } from "@/lib/website/brand-draft-service";

export async function saveBrandDraftAction(expected: DraftScope, version: number, input: unknown) {
  await assertCrmActionAllowed("settings/general/profile/brand-draft-actions.ts", "saveBrandDraftAction");
  return saveBrandDraft(expected, version, input);
}
