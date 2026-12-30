"use server";

import { createHash, randomUUID } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import type { Prisma } from "@prisma/client";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { buildContactManageWhere, getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import db from "@/lib/db";

const file = "conversations/reply-learning-actions.ts";
const conflict = { success: false as const, error: "Could not confirm the change. Reload the preference before trying again." };

async function withContact<T>(conversationId: string, contactId: string,
    run: (tx: Prisma.TransactionClient, locationId: string, userId: string) => Promise<T>) {
    if (typeof conversationId !== "string" || !conversationId || typeof contactId !== "string" || !contactId ||
        (await auth()).actor) throw new Error("Unauthorized");
    const access = await getActiveContactsAccess();
    if (!access) throw new Error("Unauthorized");
    return db.$transaction(async tx => {
        const chat = await tx.conversation.findFirst({
            where: { id: conversationId, contactId, locationId: access.locationId, deletedAt: null,
                contact: { is: buildContactManageWhere(access) } }, select: { id: true },
        });
        if (!chat) throw new Error("Unauthorized");
        return run(tx, access.locationId, access.internalUserId);
    }, { isolationLevel: "Serializable" });
}

function preference(locationId: string, contactId: string) {
    return { id: "reply-preference:" + contactId, locationId, contactId, sourceFeature: "reply_preference" };
}

export async function getContactReplyPreference(conversationId: string, contactId: string) {
    await assertCrmActionAllowed(file, "getContactReplyPreference");
    return withContact(conversationId, contactId, async (tx, locationId) => {
        const row = await tx.agentFeedback.findFirst({
            where: preference(locationId, contactId), select: { feedbackReason: true, sourceAction: true },
        });
        return { text: row?.feedbackReason ?? "", version: row?.sourceAction ?? null };
    });
}

export async function saveContactReplyPreference(conversationId: string, contactId: string, input: string, version: string | null) {
    await assertCrmActionAllowed(file, "saveContactReplyPreference");
    if (typeof input !== "string" || input.length > 400 || (version !== null && typeof version !== "string")) return conflict;
    const text = input.trim();
    try {
        return await withContact(conversationId, contactId, async (tx, locationId, userId) => {
            const where = preference(locationId, contactId);
            // Retain a revision after removal so stale editors cannot recreate forgotten text.
            const data = { feedbackReason: text || null, sourceAction: randomUUID(), metadata: { userId },
                outcome: text ? "preference" : "removed", analyzed: true };
            const result = version === null
                ? await tx.agentFeedback.createMany({ data: { ...where, ...data }, skipDuplicates: true })
                : await tx.agentFeedback.updateMany({ where: { ...where, sourceAction: version }, data });
            return result.count === 1 ? { success: true as const, text, version: data.sourceAction } : conflict;
        });
    } catch { return conflict; }
}

export async function proposeReplyRule(conversationId: string, contactId: string, input: string) {
    await assertCrmActionAllowed(file, "proposeReplyRule");
    if (typeof input !== "string" || input.length > 400 || !input.trim()) {
        return { success: false as const, error: "Enter a rule of up to 400 characters." };
    }
    const feedbackReason = input.trim();
    try {
        return await withContact(conversationId, contactId, async (tx, locationId, userId) => {
            // Record only the explicit rule. No message, draft or contact is attached.
            const id = "reply-rule:" + createHash("sha256").update(JSON.stringify([locationId, feedbackReason])).digest("hex");
            const result = await tx.agentFeedback.createMany({ data: {
                id, locationId, sourceFeature: "reply_rule", outcome: "pending", feedbackReason,
                metadata: { userId }, analyzed: true,
            }, skipDuplicates: true });
            return result.count === 1 ? { success: true as const }
                : { success: false as const, error: "This rule was already submitted for review." };
        });
    } catch { return { success: false as const, error: "Could not confirm submission. Check with an administrator before retrying." }; }
}
