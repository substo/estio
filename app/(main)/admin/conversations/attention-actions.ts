"use server";

import { readReplyRules } from "@/lib/conversations/reply-guidance";
import db from "@/lib/db";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { getConversationAssignmentUserId } from "@/lib/conversations/contact-assignment-access";
import { hydrateRankedConversationRows } from "@/lib/conversations/conversation-list-loading";
import { attentionQuery, attentionPageSize, type AttentionView } from "@/lib/conversations/attention";

export async function fetchConversationAttention(input: {
    locationId: string; accountId: string; scope: "my" | "location"; view: AttentionView; offset: number;
}) {
    await assertCrmActionAllowed("conversations/attention-actions.ts", "fetchConversationAttention");
    const access = await getActiveContactsAccess();
    if (!access || access.locationId !== input.locationId || access.userId !== input.accountId) throw new Error("Unauthorized");
    if (!["reply", "waiting", "ready", "due"].includes(input.view) ||
        !Number.isSafeInteger(input.offset) || input.offset < 0) throw new Error("Invalid view");

    const assignedUserId = getConversationAssignmentUserId(access, input.scope);
    const location = await db.location.findUniqueOrThrow({
        where: { id: access.locationId }, select: { id: true, authRealm: true, ghlLocationId: true },
    });
    const followUpDays = input.view === "due" ? (await readReplyRules(location.id)).payload.followUpDays : 0;
    const matches = await db.$queryRaw<{ id: string; reasonAt: Date; waitingReminder?: boolean }[]>(
        attentionQuery(location.id, assignedUserId, input.view, input.offset, new Date(), followUpDays),
    );
    const dates = new Map(matches.slice(0, attentionPageSize).map(row => [row.id, { reasonAt: row.reasonAt.getTime(), waitingReminder: !!row.waitingReminder }]));
    const conversations = dates.size ? await hydrateRankedConversationRows({
        location, assignedUserId, rankedConversationIds: [...dates.keys()],
    }) : [];
    return {
        rows: conversations.map(conversation => ({ conversation, ...dates.get(conversation.id)! })),
        hasMore: matches.length > attentionPageSize,
        nextOffset: input.offset + attentionPageSize,
    };
}
