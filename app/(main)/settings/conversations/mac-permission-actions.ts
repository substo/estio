"use server";

import { auth } from "@clerk/nextjs/server";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getStudioAccess } from "@/lib/studio/access";
import { macDocument, macEnabled, macRoute } from "@/lib/studio/mac-reply-access";
import { macPermission } from "@/lib/studio/mac-reply-policy";
import { settingsService } from "@/lib/settings/service";

const file = "settings/conversations/mac-permission-actions.ts";
async function admin(locationId: string) {
  const [session, active, access] = await Promise.all([auth(), resolveActiveLocation(), getStudioAccess(locationId)]);
  if (
    session.actor ||
    !session.sessionId ||
    !access ||
    session.userId !== access.userId ||
    access.role !== "ADMIN" ||
    active.status !== "authorized" ||
    active.role !== "ADMIN" ||
    active.user?.clerkId !== session.userId ||
    active.location?.id !== locationId ||
    active.location.authRealm !== access.app ||
    access.locationId !== locationId
  )
    return null;
  return { app: access.app, accountId: access.userId, actorUserId: active.user.id };
}

export async function readMacPermission(locationId: string) {
  await assertCrmActionAllowed(file, "readMacPermission");
  const actor = await admin(locationId);
  if (!actor) return null;
  const doc = await settingsService.getDocument(macDocument(locationId));
  const parsed = macPermission.safeParse(doc?.payload);
  const approved = parsed.success && parsed.data.status === "approved" ? parsed.data : null;
  const device = await macRoute(actor.app, locationId, actor.accountId).catch(() => null);
  if (!approved && !device) return null;
  return {
    version: doc?.version ?? 0,
    approved: !!approved,
    current: approved ? approved.provider + " · Mac ending in " + approved.deviceId.slice(-6) : "",
    device: device && { id: device.deviceId, name: device.name, provider: device.provider },
  };
}

export async function changeMacPermission(
  locationId: string,
  version: number,
  decision: { deviceId: string; provider: string; consent: true } | null,
) {
  await assertCrmActionAllowed(file, "changeMacPermission");
  const actor = await admin(locationId);
  if (!actor || !Number.isSafeInteger(version) || version < 0) return false;
  const device = decision && macEnabled(actor.app) ? await macRoute(actor.app, locationId, actor.accountId) : null;
  if (
    decision !== null &&
    (!device ||
      decision?.consent !== true ||
      device.deviceId !== decision.deviceId ||
      device.provider !== decision.provider)
  )
    return false;
  const payload = macPermission.parse(
    device
      ? {
          status: "approved",
          app: actor.app,
          locationId,
          provider: device.provider,
          deviceId: device.deviceId,
          owner: actor.accountId,
          approvedBy: actor.actorUserId,
          approvedAt: new Date().toISOString(),
        }
      : { status: "off" },
  );
  await settingsService.upsertDocument({
    ...macDocument(locationId),
    payload,
    expectedVersion: version,
    actorUserId: actor.actorUserId,
  });
  return true;
}
