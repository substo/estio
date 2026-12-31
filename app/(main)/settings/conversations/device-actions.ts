"use server";

import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { getStudioAccess } from "@/lib/studio/access";
import { prepareReplyOffer, replyRequest, uncertain, type ReplyDeviceStatus } from "@/lib/studio/reply-device";
import { replyStart } from "@/lib/studio/reply-device-policy";

const file = "settings/conversations/device-actions.ts";
const unavailable: ReplyDeviceStatus = { status: "failed", error: "Check your workspace, Mac connection and current settings before continuing." };

async function admin(locationId: string) {
  const [state, active, access] = await Promise.all([auth(), resolveActiveLocation(), getStudioAccess(locationId)]);
  if (state.actor || !access || !active.user || active.status !== "authorized" || access.role !== "ADMIN" ||
    active.role !== "ADMIN" || active.location?.authRealm !== access.app || active.location.id !== locationId ||
    access.locationId !== locationId || active.user.clerkId !== access.userId || state.userId !== access.userId) return null;
  return { ...access, localUserId: active.user.id };
}

export async function getReplyDeviceOffer(locationId: string) {
  await assertCrmActionAllowed(file, "getReplyDeviceOffer");
  try {
    const actor = await admin(locationId);
    return actor ? (await prepareReplyOffer(actor))?.offer ?? null : null;
  } catch { return null; }
}

export async function startReplyDeviceRequest(locationId: string, input: z.infer<typeof replyStart>): Promise<ReplyDeviceStatus> {
  await assertCrmActionAllowed(file, "startReplyDeviceRequest");
  const parsed = replyStart.safeParse(input);
  if (!parsed.success) return unavailable;
  const { token, requestId, operation, consent } = parsed.data;
  try {
    const actor = await admin(locationId);
    if (!actor) return unavailable;
    const current = await prepareReplyOffer(actor, operation);
    if (!current || current.offer.token !== token) return unavailable;
    return await replyRequest(actor, requestId, "enqueue", { ...current.binding, operation, consent, requestId });
  } catch { return uncertain; }
}

export async function readReplyDeviceRequest(locationId: string, requestId: string, cancel = false): Promise<ReplyDeviceStatus> {
  await assertCrmActionAllowed(file, "readReplyDeviceRequest");
  if (!z.string().uuid().safeParse(requestId).success || typeof cancel !== "boolean") return unavailable;
  try {
    const actor = await admin(locationId);
    return actor ? await replyRequest(actor, requestId, cancel ? "cancel" : "read") : unavailable;
  } catch { return uncertain; }
}
