"use server";

import { randomUUID } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { getStudioAccess } from "@/lib/studio/access";
import { macStart, macTarget, type MacStatus, type MacTarget } from "@/lib/studio/mac-reply-policy";
import { macEnabled, macOffer } from "@/lib/studio/mac-reply-access";
import { macRequest } from "@/lib/studio/mac-reply-queue";

const file = "conversations/mac-reply-actions.ts";
async function requester(input: MacTarget) {
  const parsed = macTarget.safeParse(input);
  if (!parsed.success) return null;
  const target = parsed.data;
  const [session, access] = await Promise.all([auth(), getStudioAccess(target.locationId)]);
  if (
    session.actor ||
    !session.sessionId ||
    !access ||
    session.userId !== target.accountId ||
    access.userId !== target.accountId ||
    access.locationId !== target.locationId ||
    !macEnabled(access.app)
  )
    return null;
  return { app: access.app, target };
}

export async function getMacReplyOffer(input: MacTarget) {
  await assertCrmActionAllowed(file, "getMacReplyOffer");
  if (!macEnabled("estio") && !macEnabled("substo")) return null;
  try {
    const actor = await requester(input);
    if (!actor) return null;
    const requestId = randomUUID();
    const offer = await macOffer(actor.app, actor.target, requestId);
    return offer
      ? {
          requestId,
          token: offer.token,
          device: offer.device.name,
          provider: offer.device.provider + (offer.device.model ? " · " + offer.device.model : ""),
          ...offer.fields,
        }
      : null;
  } catch {
    return null;
  }
}

export async function startMacReply(input: MacTarget, request: z.infer<typeof macStart>): Promise<MacStatus> {
  await assertCrmActionAllowed(file, "startMacReply");
  try {
    const actor = await requester(input);
    const parsed = macStart.safeParse(request);
    if (!actor || !parsed.success) return { status: "failed" };
    return await macRequest(actor.app, actor.target, parsed.data.requestId, "start", parsed.data.token);
  } catch {
    return { status: "unknown" };
  }
}

export async function readMacReply(input: MacTarget, requestId: string, cancel = false): Promise<MacStatus> {
  await assertCrmActionAllowed(file, "readMacReply");
  try {
    const actor = await requester(input);
    if (!actor || !z.string().uuid().safeParse(requestId).success || typeof cancel !== "boolean")
      return { status: "failed" };
    return await macRequest(actor.app, actor.target, requestId, cancel ? "cancel" : "read");
  } catch {
    return { status: "unknown" };
  }
}
