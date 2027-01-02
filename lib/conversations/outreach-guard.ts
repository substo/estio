import { approvalPhoneWhere } from "@/lib/auth/iphone-approval-policy";
import type { Prisma } from "@prisma/client";
import type { ActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { buildConversationVisibilityWhere } from "./contact-assignment-access";
import db from "@/lib/db";
import { draftMessageWhere } from "./internal-message-visibility";
import { outreachChannel, outreachDecision } from "./outreach";

type OutreachContext = {
    locationId: string;
    contactId: string;
    conversationId: string;
    channel?: string | null;
    automated?: boolean;
    body?: string | null;
    delivery?: boolean;
    inspectCalendar?: boolean;
    actorUserId?: string | null;
    expectedPhone?: string | null;
    expectedRemoteId?: string;
    substoApprovalDeviceId?: string;
    substoLinkedSessionId?: string;
};

const revokedTags = new Set(["stop", "unsubscribe", "unsubscribed", "do_not_contact", "dnc", "revoked_consent", "opt_out", "opted_out"]);
const stale = "Outreach held. Check the conversation, recipient and current access.";
const restricted = "Outreach held. This contact requested no further contact.";
const uncertain = "Outreach held. Review the contact’s request before any follow-up.";

export class OutreachHoldError extends Error {
    readonly status = 403;
}

// Read on every check. The adoption and activation web slots share this
// database decision, including after a traffic rollback. Never cache it.
async function enforcementActive(client: Prisma.TransactionClient) {
    const [row] = await client.$queryRaw<{ active: boolean }[]>`SELECT public.conversation_outreach_active() AS active`;
    if (typeof row?.active !== "boolean") throw new Error("Cannot verify outreach rollout.");
    return row.active;
}

// Reconcile at read time so pre-existing threads, late sync and messages in the
// trash count too. Never use a draft's truncated history or its optional rules.
async function reconcileHistory(client: Prisma.TransactionClient, { locationId, contactId }: Pick<OutreachContext, "locationId" | "contactId">, persist = true) {
    const observed = new Set<string>();
    let after: string | undefined;
    while (true) {
        const rows = await client.message.findMany({
            where: {
                ...draftMessageWhere(), direction: "inbound", conversation: { locationId, contactId },
                ...(after ? { id: { gt: after } } : {}),
            },
            select: { id: true, body: true, subject: true, createdAt: true },
            orderBy: { id: "asc" }, take: 200,
        });
        const events = rows.flatMap(row => {
            const decision = outreachDecision([row.subject, row.body].filter(Boolean).join(". "));
            const scopes = [
                ...decision.channels,
                ...(decision.broad ? ["all"] : []),
                ...(decision.quoteDeclined ? ["quote"] : []),
                ...(decision.review ? ["review"] : []),
            ];
            return scopes.map(scope => ({
                sourceMessageId: row.id, occurredAt: row.createdAt, scope,
                reason: scope === "quote" ? "declined_quote" : scope === "review" ? "uncertain_request" : "opt_out",
            }));
        });
        // A replay cannot replace a reviewed decision. Keep this compatible
        // with workers using the previous generated client during rollout.
        for (const event of events) observed.add(event.scope);
        if (persist && events.length) await client.$executeRaw`
            INSERT INTO "OutreachRestriction" ("locationId", "contactId", "sourceMessageId", "occurredAt", scope, reason)
            SELECT ${locationId}, ${contactId}, "sourceMessageId", "occurredAt", scope, reason
            FROM jsonb_to_recordset(${JSON.stringify(events)}::jsonb)
              AS e("sourceMessageId" text, "occurredAt" timestamp, scope text, reason text)
            ON CONFLICT DO NOTHING`;
        if (rows.length < 200) break;
        after = rows[rows.length - 1].id;
    }
    return observed;
}

// Retain only restriction evidence when staff permanently delete a thread.
// The row lock prevents an inbound insert racing the final read and cascade.
export async function purgeTrashedConversations(access: ActiveContactsAccess, ids: string[]) {
    if (!ids.length) return { count: 0 };
    return db.$transaction(async tx => {
        const where = {
            ...buildConversationVisibilityWhere(access, "location"),
            id: { in: ids }, deletedAt: { not: null },
        };
        const locked = await tx.$queryRaw<{ contactId: string }[]>`
            SELECT "contactId" FROM "Conversation"
            WHERE "locationId" = ${access.locationId} AND "deletedAt" IS NOT NULL AND id = ANY(${ids}::text[])
            ORDER BY id FOR UPDATE`;
        if (locked.length !== ids.length) throw new Error("The selected conversations changed. Refresh the inbox.");
        if (!await enforcementActive(tx)) throw new Error("Permanent removal is paused during the inbox update. Please try again later.");
        for (const { contactId } of locked) await reconcileHistory(tx, { locationId: access.locationId, contactId });
        const result = await tx.conversation.deleteMany({ where });
        if (result.count !== ids.length) throw new Error("Conversation access changed. Refresh the inbox.");
        return result;
    }, { timeout: 30000 });
}

async function restrictionScopes(context: OutreachContext) {
    // During adoption keep the protective read, with no writes to the new table.
    const activeAtStart = await enforcementActive(db);
    const inspect = context.inspectCalendar === true && !context.delivery;
    const observed = await reconcileHistory(db, context, activeAtStart && !inspect);
    if (!activeAtStart) {
        if (!await enforcementActive(db)) return observed;
        if (!inspect) await reconcileHistory(db, context);
    }
    const { locationId, contactId } = context;
    const active = await db.$queryRaw<{ scope: string }[]>`
        SELECT DISTINCT scope FROM "OutreachRestriction"
        WHERE "locationId" = ${locationId} AND "contactId" = ${contactId} AND "resolvedAt" IS NULL`;
    // Calendar inspection cannot persist evidence. Fail closed on any unrecorded stop.
    return new Set([...active.map(event => event.scope), ...(inspect ? observed : [])]);
}

export async function outreachHoldReason(context: OutreachContext): Promise<string | null> {
    const { locationId, conversationId, contactId, actorUserId, delivery } = context;
    const channel = outreachChannel(context.channel);
    if (!locationId || !conversationId || !contactId || (delivery && !channel)) return stale;
    // Pin manual Substo replies to the selected account or approval device.
    const approvalId = context.substoApprovalDeviceId;
    const approval = delivery && channel === "sms" && !context.automated && actorUserId && context.expectedPhone &&
        typeof approvalId === "string" && approvalId;
    const sessionId = context.substoLinkedSessionId;
    const linked = delivery && channel === "whatsapp" && context.automated === false && actorUserId
        && context.expectedPhone && typeof sessionId === "string" && sessionId;
    const deliveryLocation: Prisma.LocationWhereInput = linked
        ? { authRealm: "substo", whatsappProviderMode: "web_bridge",
            whatsappWebBridgeSessions: { some: { id: linked, locationId, isDefaultOutbound: true } } }
        : approval
        ? { authRealm: "substo", smsRelayEnabled: true, smsRelayDevices: { some: approvalPhoneWhere(locationId, approval) } }
        : { authRealm: "estio" };
    try {
        const current = await db.conversation.findFirst({
            where: {
                id: conversationId, locationId, contactId, deletedAt: null, archivedAt: null,
                contact: { locationId },
                ...(delivery ? { location: deliveryLocation } : {}),
            },
            select: { contact: { select: { tags: true, phone: true, ghlContactId: true, assignedUserId: true } } },
        });
        if (!current) return stale;
        const contact = current.contact;
        if (context.expectedRemoteId !== undefined && contact.ghlContactId !== context.expectedRemoteId) return stale;
        if (context.expectedPhone !== undefined &&
            (contact.phone || "").replace(/\D/g, "") !== (context.expectedPhone || "").replace(/\D/g, "")) return stale;
        if (actorUserId !== undefined) {
            if (!actorUserId) return stale;
            const member = await db.userLocationRole.findFirst({
                where: { userId: actorUserId, locationId, user: { locations: { some: { id: locationId } } } },
                select: { role: true },
            });
            if (!member || (member.role !== "ADMIN" && contact.assignedUserId !== actorUserId)) return stale;
        }
        const scopes = await restrictionScopes(context);
        for (const raw of contact.tags) {
            const tag = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
            if (revokedTags.has(tag)) scopes.add("all");
            const tagged = /^(?:no_|stop_|unsubscribe_|opt_out_)(email|sms|whatsapp|call)$/.exec(tag);
            if (tagged) scopes.add(tagged[1]);
        }
        if (scopes.has("all")) return restricted;
        // The channel decides whether to hold. The explanation must include every declined channel.
        if (!channel || scopes.has(channel)) {
            const names = (["email", "sms", "whatsapp", "call"] as const)
                .filter(key => scopes.has(key))
                .map(key => ({ email: "email", sms: "SMS", whatsapp: "WhatsApp", call: "phone calls" })[key]);
            if (names.length) {
                const list = new Intl.ListFormat("en-GB").format(names);
                return `Outreach held. The contact declined ${list}.`;
            }
        }
        for (const scope of scopes) {
            if (scope === "quote") {
                if (context.automated || /\b(?:quot(?:e|ation|ing)s?|estimates?)\b/i.test(context.body || "")) {
                    return "Outreach held. The contact declined a quote. Review any support request separately.";
                }
            } else if (scope === "review" || !outreachChannel(scope)) {
                return uncertain;
            }
        }
        return null;
    } catch {
        return "Outreach held. Contact restrictions could not be verified.";
    }
}

export async function requireOutreachDelivery(context: OutreachContext) {
    const reason = await outreachHoldReason({ ...context, delivery: true });
    if (reason) throw new OutreachHoldError(reason);
}
