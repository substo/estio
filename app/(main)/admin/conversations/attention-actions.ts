"use server";

import { readReplyRules } from "@/lib/conversations/reply-guidance";
import db from "@/lib/db";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { resolveSnoozes, activeSnoozes, type Snooze } from "@/lib/conversations/attention-snooze";
import { buildVisibleMessageSourceWhere } from "@/lib/conversations/internal-message-visibility";
import { buildConversationVisibilityWhere } from "@/lib/conversations/contact-assignment-access";
import { canAssignContactTo, buildContactManageWhere, getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { getConversationAssignmentUserId } from "@/lib/conversations/contact-assignment-access";
import { hydrateRankedConversationRows } from "@/lib/conversations/conversation-list-loading";
import { attentionQuery, attentionPageSize, type AttentionView } from "@/lib/conversations/attention";

export async function fetchConversationAttention(input: {
    snoozes?: Snooze[];
    locationId: string; accountId: string; scope: "my" | "location"; view: AttentionView; offset: number;
}) {
    await assertCrmActionAllowed("conversations/attention-actions.ts", "fetchConversationAttention");
    const access = await getActiveContactsAccess();
    if (!access || access.locationId !== input.locationId || access.userId !== input.accountId) throw new Error("Unauthorized");
    if (!["reply", "waiting", "ready", "failed", "due", "snoozed"].includes(input.view) ||
        !Number.isSafeInteger(input.offset) || input.offset < 0) throw new Error("Invalid view");

    const assignedUserId = getConversationAssignmentUserId(access, input.scope);
    const location = await db.location.findUniqueOrThrow({
        where: { id: access.locationId }, select: { id: true, authRealm: true, ghlLocationId: true },
    });
    const followUpDays = input.view === "due" ? (await readReplyRules(location.id)).payload.followUpDays : 0;
    const entries = activeSnoozes(input.snoozes);
    const chats = entries.length ? await db.conversation.findMany({
        where: { ...buildConversationVisibilityWhere(access, input.scope), deletedAt: null,
            contact: { is: { locationId: location.id, assignedUserId } }, id: { in: entries.map(s => s.id) } },
        select: { id: true, _count: inboundCount },
    }) : [];
    const counts = new Map(chats.map(c => [c.id, c._count.messages]));
    const { woke, asleep } = resolveSnoozes(entries, counts);
    const matches = await db.$queryRaw<{ id: string; reasonAt: Date; waitingReminder?: boolean }[]>(
        attentionQuery(location.id, assignedUserId, input.view, input.offset, new Date(), followUpDays, [...asleep.keys()]),
    );
    const dates = new Map(matches.slice(0, attentionPageSize).map(row => [row.id, { reasonAt: asleep.get(row.id) && input.view === "snoozed" ? asleep.get(row.id)! : row.reasonAt.getTime(), waitingReminder: !!row.waitingReminder }]));
    const conversations = dates.size ? await hydrateRankedConversationRows({
        location, assignedUserId, rankedConversationIds: [...dates.keys()],
    }) : [];
    return {
        woke,
        rows: conversations.map(conversation => ({ conversation, ...dates.get(conversation.id)! })),
        hasMore: matches.length > attentionPageSize,
        nextOffset: input.offset + attentionPageSize,
    };
}

const inboundCount = { select: { messages: { where: {
    direction: "inbound", ...buildVisibleMessageSourceWhere(),
    type: { notIn: ["NOTE", "TYPE_NOTE", "TYPE_ACTIVITY", "TYPE_CALL"] },
} } } };

type ChatTarget = { locationId: string; accountId: string; id: string; contactId: string };

export async function fetchChatOwnership(input: ChatTarget) {
    await assertCrmActionAllowed("conversations/attention-actions.ts", "fetchChatOwnership");
    const access = await getActiveContactsAccess(input.locationId);
    if (!access || access.userId !== input.accountId || access.locationId !== input.locationId ||
        typeof input.id !== "string" || !input.id || typeof input.contactId !== "string" || !input.contactId) throw new Error("Unauthorized");
    const chat = await db.conversation.findFirstOrThrow({
        where: { ...buildConversationVisibilityWhere(access, "location"), id: input.id, deletedAt: null,
            contactId: input.contactId, contact: { is: { locationId: access.locationId,
                assignedUserId: getConversationAssignmentUserId(access, "location") } } },
        select: { _count: inboundCount, contact: { select: { assignedUserId: true } } },
    });
    const owner = chat.contact?.assignedUserId ?? null;
    const users = await db.user.findMany({
        where: { locations: { some: { id: access.locationId } }, locationRoles: { some: { locationId: access.locationId } },
            ...(access.role === "ADMIN" ? {} : { id: owner ?? "" }) },
        select: { id: true, name: true, firstName: true, lastName: true, email: true },
    });
    const people = users.map(u => ({ id: u.id, label: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.name || u.email }));
    return { owner, inbound: chat._count.messages,
        label: owner ? people.find(u => u.id === owner)?.label || "Unavailable" : "Unassigned",
        choices: access.role === "ADMIN" ? people.filter(u => u.id !== owner) : [] };
}

export async function transferChatOwnership(input: ChatTarget & { owner: string | null; next: string }) {
    await assertCrmActionAllowed("conversations/attention-actions.ts", "transferChatOwnership");
    const access = await getActiveContactsAccess(input.locationId);
    if (!access || access.userId !== input.accountId || access.locationId !== input.locationId ||
        access.role !== "ADMIN" || !canAssignContactTo(access, input.next) ||
        typeof input.next !== "string" || !input.next || input.next === input.owner ||
        (input.owner !== null && typeof input.owner !== "string") ||
        typeof input.id !== "string" || typeof input.contactId !== "string") throw new Error("Unauthorized");
    const locationId = access.locationId;
    await db.$transaction(async tx => {
        await tx.user.findFirstOrThrow({ where: { id: input.next, locations: { some: { id: locationId } },
            locationRoles: { some: { locationId } } }, select: { id: true } });
        const result = await tx.contact.updateMany({
            where: { ...buildContactManageWhere(access), id: input.contactId, assignedUserId: input.owner,
                conversations: { some: { id: input.id, locationId, deletedAt: null } } },
            data: { assignedUserId: input.next, leadAssignedToAgent: input.next },
        });
        if (result.count !== 1) throw new Error("Contact changed");
    }, { isolationLevel: "Serializable" });
}
