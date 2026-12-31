import { AI_PROPERTY_EVIDENCE_MESSAGE_SOURCE } from "./internal-message-visibility";
import { Prisma } from "@prisma/client";

export type AttentionView = "reply" | "failed" | "ready" | "waiting" | "due" | "snoozed";
export const attentionPageSize = 40;

// Prisma binds JS dates as timestamptz. These CRM columns store UTC without
// a time zone. Do not let the database session shift a due or expiry boundary.
function utcTimestamp(date: Date) {
    return Prisma.sql`(${date}::timestamptz AT TIME ZONE 'UTC')`;
}

export function attentionQuery(
    locationId: string, assignedUserId: string | undefined, view: AttentionView, offset: number, now: Date, followUpDays = 0, snoozed: string[] = [],
) {
    // Limit the event lookup to one indexed row per chat before filtering direction.
    // A failed send or an internal note cannot answer an incoming message.
    const reminders = view === "due" && Number.isInteger(followUpDays) && followUpDays > 0 && followUpDays <= 30;
    const cutoff = new Date(now.getTime() - followUpDays * 86_400_000);
    const latest = Prisma.sql`
        SELECT CASE WHEN m.direction = ${view === "reply" ? "inbound" : "outbound"}
            ${view === "failed" ? Prisma.sql`AND LOWER(m.status) IN ('failed', 'undelivered', 'error')` : Prisma.empty}
            ${reminders ? Prisma.sql`AND LOWER(c.status) <> 'closed' AND m."createdAt" <= ${utcTimestamp(cutoff)}` : Prisma.empty}
            THEN m."createdAt" END
        FROM "Message" m WHERE m."conversationId" = c.id
          AND (m.source IS NULL OR m.source <> ${AI_PROPERTY_EVIDENCE_MESSAGE_SOURCE})
          ${view === "failed" ? Prisma.sql`AND m.direction = 'outbound'` : Prisma.sql`AND m.direction IN ('inbound', 'outbound')`}
          AND UPPER(m.type) NOT IN ('NOTE', 'TYPE_NOTE', 'TYPE_ACTIVITY', 'TYPE_CALL')
          ${view === "failed" ? Prisma.empty : Prisma.sql`AND LOWER(m.status) NOT IN ('failed', 'undelivered', 'error')`}
          AND LOWER(m.status) NOT IN ('draft', 'pending', 'queued', 'sending', 'scheduled', 'cancelled', 'canceled')
        ORDER BY m."createdAt" DESC, m.id DESC LIMIT 1
    `;
    const event = view === "snoozed" ? Prisma.sql`SELECT ${utcTimestamp(now)}` : view === "due" ? Prisma.sql`
        SELECT MIN(t."dueAt") FROM "ContactTask" t
        WHERE t."locationId" = c."locationId" AND t."contactId" = c."contactId"
          AND (t."conversationId" IS NULL OR t."conversationId" = c.id)
          AND t.status = 'open' AND t."completedAt" IS NULL AND t."deletedAt" IS NULL
          AND t."dueAt" <= ${utcTimestamp(now)}
    ` : view === "ready" ? Prisma.sql`
        SELECT MAX(s."createdAt") FROM "AiSuggestedResponse" s
        WHERE s."locationId" = c."locationId" AND s."conversationId" = c.id
          AND (s."contactId" IS NULL OR s."contactId" = c."contactId")
          AND s.status = 'pending' AND (s."expiresAt" IS NULL OR s."expiresAt" > ${utcTimestamp(now)})
          AND s."createdAt" >= c."lastMessageAt"
          AND TRIM(s.body) <> ''
    ` : latest;
    // Keep an explicit task date when both reasons apply. Test the cutoff after
    // ordering messages so an old outbound cannot outrank a newer reply.
    const extra = reminders ? Prisma.sql`, (${latest}) AS "waitingAt"` : Prisma.empty;
    const result = reminders ? Prisma.sql`
        SELECT id, COALESCE("reasonAt", "waitingAt") AS "reasonAt", ("reasonAt" IS NULL) AS "waitingReminder"
        FROM candidates WHERE "reasonAt" IS NOT NULL OR "waitingAt" IS NOT NULL
    ` : Prisma.sql`SELECT id, "reasonAt" FROM candidates WHERE "reasonAt" IS NOT NULL`;
    return Prisma.sql`
        WITH candidates AS MATERIALIZED (
            SELECT c.id, (${event}) AS "reasonAt"${extra}
            FROM "Conversation" c
            JOIN "Contact" k ON k.id = c."contactId" AND k."locationId" = c."locationId"
            WHERE c."locationId" = ${locationId} AND c."deletedAt" IS NULL AND c."archivedAt" IS NULL
            ${view === "snoozed"
                ? snoozed.length ? Prisma.sql`AND c.id IN (${Prisma.join(snoozed)})` : Prisma.sql`AND FALSE`
                : snoozed.length && (view === "reply" || view === "due")
                    ? Prisma.sql`AND c.id NOT IN (${Prisma.join(snoozed)})` : Prisma.empty}
            ${assignedUserId === undefined ? Prisma.empty : Prisma.sql`AND k."assignedUserId" = ${assignedUserId}`}
        )
        ${result}
        ORDER BY "reasonAt" ASC, id ASC LIMIT ${attentionPageSize + 1} OFFSET ${offset}
    `;
}
