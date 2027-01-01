"use server";
import { capture } from "./visit";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
export async function openedBusiness(locationId: string) {
  await assertCrmActionAllowed("access/opened.ts", "openedBusiness");
  if (typeof locationId !== "string" || !locationId || locationId.length > 255) return;
  await capture(locationId, false);
}
