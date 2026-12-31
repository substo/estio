import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { inboundSource } from "@/app/(main)/admin/conversations/_components/inbound-next-step";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { getActiveContactsAccess, type ActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { buildVisibleMessageSourceWhere, draftMessageWhere } from "@/lib/conversations/internal-message-visibility";
import db from "@/lib/db";
import { isGhlIntegrationEnabled } from "@/lib/ghl/integration-gate";
import { GOOGLE_TOKEN_SECRET_KEYS } from "@/lib/google/credentials";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";
import { buildReminderJobRows } from "./reminders";
import type { TaskProvider } from "./types";

const id = z.string().min(1).max(256);
const target = z.object({
  locationId: id, accountId: id, conversationId: id, contactId: id, latestMessageId: id,
  body: z.string().trim().min(1).max(100_000),
}).strict();
const proposal = target.extend({
  reviewId: id,
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(8000).optional(),
  owner: z.enum(["me", "unassigned"]),
  dueAt: z.string().datetime().optional(),
});
const review = z.union([target, proposal]);
export type ConversationTaskReviewInput = z.input<typeof review>;
export type ReviewedConversationTaskInput = z.input<typeof proposal>;

type Tx = Prisma.TransactionClient;
type Receipt = {
  reviewId: string; revision: string; payloadHash: string;
  taskId: string | null; reminders: number; sync: number; fresh: boolean;
};
type Failure = { success: false; error: string };
const stale: Failure = { success: false, error: "The conversation or task changed. Reopen Next steps to review it again." };
const invalid: Failure = { success: false, error: "Check the task details and reopen Next steps." };

function digest(fields: unknown[]) {
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

function fingerprint(input: ReviewedConversationTaskInput) {
  return digest([input.title, input.description || null, input.owner, input.dueAt || null]);
}

async function currentSource(tx: Tx, input: ConversationTaskReviewInput, access: ActiveContactsAccess) {
  const { locationId, conversationId, contactId, latestMessageId } = input;
  const { internalUserId } = access;
  const realm = await getRequestAuthRealm();

  // Serialize approvals with each other and incoming messages (the Message FK needs a key-share
  // lock on this chat). Check the latest visible row AFTER waiting for any earlier insert.
  const [scope] = await tx.$queryRaw<{
    assignedUserId: string | null; contactUpdated: Date; roleUpdated: Date; ghl: boolean;
  }[]>`
    SELECT c."assignedUserId", c."updatedAt" AS "contactUpdated", r."updatedAt" AS "roleUpdated",
      (COALESCE(l."ghlAccessToken",'') <> '' AND COALESCE(l."ghlLocationId",'') <> '') AS ghl
    FROM "Conversation" chat
    JOIN "Contact" c ON c.id = chat."contactId" AND c."locationId" = chat."locationId"
    JOIN "Location" l ON l.id = chat."locationId"
    JOIN "_LocationToUser" lu ON lu."A" = l.id
    JOIN "User" u ON u.id = lu."B" AND u."authRealm" = l."authRealm"
    JOIN access_request a ON a.realm = l."authRealm"::text AND a.subject = u."clerkId" AND a.state = 'active'
    JOIN "UserLocationRole" r ON r."userId" = u.id AND r."locationId" = l.id
    JOIN "Message" m ON m."conversationId" = chat.id AND m.id = ${latestMessageId}
    WHERE chat.id = ${conversationId} AND c.id = ${contactId} AND l.id = ${locationId}
      AND u.id = ${internalUserId} AND u."clerkId" = ${input.accountId} AND l."authRealm"::text = ${realm}
      AND r.role::text = ${access.role} AND r."contactAccessScope"::text = ${access.contactAccessScope}
      AND (r.role = 'ADMIN' OR c."assignedUserId" = u.id)
      AND chat."deletedAt" IS NULL AND chat."archivedAt" IS NULL AND chat.status IN ('open', 'active')
    ${"title" in input ? Prisma.sql`FOR UPDATE OF chat` : Prisma.sql`FOR SHARE OF chat`}
    FOR SHARE OF c, l, lu, u, a, r, m`;
  if (!scope) return null;

  const messages = await tx.message.findMany({
    where: { conversationId, ...buildVisibleMessageSourceWhere() },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 2,
    select: { id: true, conversationId: true, createdAt: true, updatedAt: true, direction: true,
      type: true, subject: true, body: true, source: true, status: true },
  });
  const latest = messages[0];
  if (!latest || latest.id !== latestMessageId || latest.body?.trim() !== input.body ||
      draftMessageWhere().status.notIn.includes(latest.status.toLowerCase()) ||
      !inboundSource({ id: conversationId, contactId, status: "open" }, messages.map(m => ({
        ...m, contactId, body: m.body ?? "", dateAdded: m.createdAt.toISOString(),
        direction: m.direction as "inbound" | "outbound",
      })))) return null;

  const participants = await tx.$queryRaw`
    SELECT id, "identityKey", "contactId" FROM "ConversationParticipant"
    WHERE "conversationId" = ${conversationId} ORDER BY id FOR SHARE`;
  const providers: TaskProvider[] = [];
  if (realm === "estio" && scope.ghl && isGhlIntegrationEnabled()) providers.push("ghl");
  // For this action the creator is the only possible assignee. Use the same secret-presence
  // check as the sync worker, inside this transaction, without loading any credential.
  const google = await tx.settingsSecret.findFirst({
    where: { scopeType: "USER", scopeId: internalUserId, domain: SETTINGS_DOMAINS.USER_GOOGLE_INTEGRATIONS,
      secretKey: { in: [...GOOGLE_TOKEN_SECRET_KEYS] } },
    select: { id: true },
  });
  if (google) providers.push("google");

  const operationKey = digest([realm, locationId, internalUserId, conversationId, contactId, latestMessageId]);
  const revision = digest([operationKey, access.userId, access.role, access.contactAccessScope, scope, participants, latest, providers]);
  const [receipt] = await tx.$queryRaw<Receipt[]>`
    SELECT "reviewId", revision, "payloadHash", "taskId", reminders, sync,
      "reviewedAt" > CURRENT_TIMESTAMP - INTERVAL '15 minutes' AS fresh
    FROM "ConversationTaskReview" WHERE "operationKey" = ${operationKey} FOR UPDATE`;
  if (receipt?.taskId && !await tx.contactTask.findFirst({
    where: { id: receipt.taskId, locationId, conversationId, contactId, createdByUserId: internalUserId, deletedAt: null },
    select: { id: true },
  })) return null;
  return { operationKey, revision, receipt, providers, internalUserId };
}

type Source = NonNullable<Awaited<ReturnType<typeof currentSource>>>;

async function withSource<T>(input: ConversationTaskReviewInput, run: (tx: Tx, source: Source) => Promise<T>) {
  const access = await getActiveContactsAccess(input.locationId);
  if (!access || access.userId !== input.accountId || access.locationId !== input.locationId) return stale;
  return db.$transaction(async tx => {
    const source = await currentSource(tx, input, access);
    return source ? run(tx, source) : stale;
  });
}

// Opening the editor is read-only. Binding the final edits issues a short-lived, opaque ID.
// Changing a pending proposal invalidates the previous ID. A committed result is immutable.
export async function reviewNextStep(value: ConversationTaskReviewInput) {
  const parsed = review.safeParse(value);
  if (!parsed.success) return invalid;
  const input = parsed.data;
  return withSource(input, async (tx, { operationKey, revision, receipt }) => {
    if (receipt?.taskId) {
      if ("title" in input && receipt.payloadHash !== fingerprint(input)) {
        return { success: false as const, error: "A task was already saved with different details. Reopen Tasks to check it." };
      }
      const { reviewId, taskId, reminders, sync } = receipt;
      return { success: true as const, reviewId, taskId, reminders, sync };
    }
    const empty = { success: true as const, taskId: null, reminders: 0, sync: 0 };
    if (!("title" in input)) return { ...empty, reviewId: revision };
    if (input.reviewId !== revision) return stale;
    const payloadHash = fingerprint(input);
    if (receipt?.fresh && receipt.revision === revision && receipt.payloadHash === payloadHash) {
      return { ...empty, reviewId: receipt.reviewId };
    }
    const reviewId = randomUUID();
    await tx.$executeRaw`
      INSERT INTO "ConversationTaskReview" ("operationKey", "reviewId", revision, "payloadHash")
      VALUES (${operationKey}, ${reviewId}::uuid, ${revision}, ${payloadHash})
      ON CONFLICT ("operationKey") DO UPDATE SET "reviewId" = EXCLUDED."reviewId",
        revision = EXCLUDED.revision, "payloadHash" = EXCLUDED."payloadHash", "reviewedAt" = CURRENT_TIMESTAMP
      WHERE "ConversationTaskReview"."taskId" IS NULL`;
    return { ...empty, reviewId };
  });
}

export async function createNextStep(value: ReviewedConversationTaskInput) {
  const parsed = proposal.safeParse(value);
  if (!parsed.success) return invalid;
  const input = parsed.data;
  return withSource(input, async (tx, { operationKey, revision, receipt, providers, internalUserId }) => {
    if (!receipt || receipt.reviewId !== input.reviewId || receipt.payloadHash !== fingerprint(input)) return stale;
    if (receipt.taskId) {
      const { taskId, reminders, sync } = receipt;
      return { success: true as const, replayed: true, taskId, reminders, sync };
    }
    if (!receipt.fresh || receipt.revision !== revision) return stale;

    const { locationId, conversationId, contactId, title } = input;
    const task = await tx.contactTask.create({
      data: {
        locationId, conversationId, contactId, title, description: input.description || null,
        dueAt: input.dueAt ? new Date(input.dueAt) : null,
        assignedUserId: input.owner === "me" ? internalUserId : null,
        createdByUserId: internalUserId, updatedByUserId: internalUserId, source: "manual",
      },
      include: {
        location: { select: { timeZone: true } },
        assignedUser: { select: { id: true, timeZone: true, taskReminderPreference: true } },
      },
    });

    // Commit both independent queues with the task. Replays never rebuild reminders, reset
    // completed jobs, or call a provider. The receipt counts describe initial scheduling only.
    const rows = buildReminderJobRows(task);
    if (rows.length) await tx.taskReminderJob.createMany({ data: rows });
    for (const provider of providers) {
      await tx.contactTaskSync.create({ data: { taskId: task.id, provider } });
      await tx.contactTaskOutbox.create({
        data: { taskId: task.id, locationId, provider, operation: "create",
          idempotencyKey: `${task.id}:${provider}:create:v${task.syncVersion}` },
      });
    }
    const reminders = rows.length;
    const sync = providers.length;
    const updated = await tx.$executeRaw`
      UPDATE "ConversationTaskReview" SET "taskId" = ${task.id}, reminders = ${reminders}, sync = ${sync}
      WHERE "operationKey" = ${operationKey} AND "reviewId" = ${input.reviewId}::uuid AND "taskId" IS NULL`;
    if (updated !== 1) throw new Error("Task review changed during creation");
    return { success: true as const, replayed: false, taskId: task.id, reminders, sync };
  });
}
