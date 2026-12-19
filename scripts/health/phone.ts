import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { z } from "zod";
import { folder, read } from "../../lib/platform-health/state";
import { save } from "../../lib/platform-backups/state";
import { identity, soleOwner } from "../../lib/platform-health/owner";
import { minute, type Issue } from "../../lib/platform-health/report";
import { phoneStatus } from "../../lib/platform-health/evidence";

// A paired device is not consent. Only an operator-approved, pinned Estio
// workspace, owner, phone and device may receive a reminder. No incident data
// goes to the conversation. Never retry an ambiguous bridge submission.
const pin = z.string().min(1).max(128);
export const enrollment = z
  .object({
    approved: z.literal(true),
    identity: z.string().regex(/^[a-f0-9]{64}$/),
    location: pin,
    phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
    sms: z.object({ device: pin, conversation: pin, noAdditionalCost: z.literal(true) }).optional(),
    whatsapp: z.object({ session: pin }).optional(),
  })
  .strict();
type Enrollment = z.infer<typeof enrollment>;
type Route = "sms" | "whatsapp";
type Status = z.infer<typeof phoneStatus>;

export async function transition(
  last: Status | null,
  incident: boolean,
  now: number,
  persist: (v: Status) => Promise<void>,
  send: () => Promise<void>,
) {
  if (last?.pending || incident === (last?.incident ?? false) || (last && now - last.at < 30 * minute)) return;
  const attempt = { incident, at: now, pending: true };
  await persist(attempt);
  await send();
  await persist({ ...attempt, pending: false });
}

export function accepts(
  user: { id: string; email: string; googleSyncEnabled: boolean; phone: string | null },
  config: Enrollment,
) {
  return user.phone === config.phone && identity(user) === config.identity;
}

async function submit(config: Enrollment, route: Route, incident: boolean, now: number) {
  const db = (await import("../../lib/db")).default;
  const locationId = config.location;
  const body = incident
    ? "Please check your Estio administrator inbox."
    : "The Estio administrator alert has cleared.";
  const id = "health-" + createHash("sha256").update([route, config.identity, now].join("/")).digest("hex");
  try {
    const users = await db.user.findMany({
      where: { authRealm: "estio", platformRole: "PLATFORM_ADMIN" },
      take: 2,
      select: { id: true, email: true, phone: true, googleSyncEnabled: true },
    });
    const user = soleOwner(users);
    if (!user || !accepts(users[0], config)) throw Error();
    const location = {
      id: locationId,
      authRealm: "estio" as const,
      userRoles: { some: { userId: user.id, role: "ADMIN" as const } },
    };
    if (route === "whatsapp" && config.whatsapp) {
      const session = await db.whatsAppWebBridgeSession.findFirst({
        where: { location, locationId, sessionId: config.whatsapp.session, status: "ready" },
        select: { id: true },
      });
      if (!session) throw Error();
      const { sendWhatsAppWebBridgeMessage } = await import("../../lib/whatsapp/web-bridge");
      await sendWhatsAppWebBridgeMessage({
        locationId,
        to: config.phone,
        text: body,
        proofMessageId: id,
        linkPreview: false,
      });
    } else if (route === "sms" && config.sms) {
      const { device: deviceId, conversation: conversationId } = config.sms;
      // Use the relay's existing sweeper. Commit the message and outbox together.
      await db.$transaction(async (tx) => {
        const target = await tx.conversation.findFirst({
          where: {
            id: conversationId,
            locationId,
            deletedAt: null,
            archivedAt: null,
            contact: { phone: config.phone, locationId },
            location: {
              ...location,
              smsRelayEnabled: true,
              smsRelayDevices: {
                some: { id: deviceId, paired: true, status: "online", capabilities: { has: "sms_relay" } },
              },
            },
          },
          select: { id: true },
        });
        if (!target) throw Error();
        const message = await tx.message.create({
          data: {
            conversationId,
            clientMessageId: id,
            body,
            type: "TYPE_SMS",
            direction: "outbound",
            status: "pending",
            source: "sms_relay",
            createdAt: new Date(now),
          },
          select: { id: true },
        });
        await tx.smsRelayOutbox.create({
          data: {
            conversationId,
            locationId,
            messageId: message.id,
            deviceId,
            toNumber: config.phone,
            body,
            idempotencyKey: "sms-relay:" + locationId + ":" + message.id,
          },
        });
      });
    } else throw Error();
  } finally {
    await db.$disconnect();
  }
}

export async function phoneOwner(keys: Issue[]) {
  if (process.env.HEALTH_PHONE !== "approved") return;
  const config = await read(enrollment, "/root/.config/estio/health-phone.json");
  if (!config) throw Error();
  for (const route of ["sms", "whatsapp"] as const) {
    if (!config[route]) continue;
    const name = route + ".json";
    const file = folder + "/" + name;
    const exists = await stat(file)
      .then(() => true)
      .catch((e) => {
        if (e.code !== "ENOENT") throw e;
        return false;
      });
    const last = await read(phoneStatus, file);
    if (exists && !last) continue;
    const now = Date.now();
    await transition(
      last,
      !!keys.length,
      now,
      (s) => save(name, s, folder),
      () => submit(config, route, !!keys.length, now),
    ).catch(() => console.error("Phone reminder requires review"));
  }
}
