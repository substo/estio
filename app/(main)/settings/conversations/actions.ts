"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { buildConversationVisibilityWhere } from "@/lib/conversations/contact-assignment-access";
import { buildVisibleMessageSourceWhere } from "@/lib/conversations/internal-message-visibility";
import { replyDocument } from "@/lib/conversations/reply-guidance";
import { chooseReplySkill, defaultReplyRules, replySkills, type ReplyRealm, type ReplyRules } from "@/lib/conversations/reply-rules";
import db from "@/lib/db";
import { SettingsVersionConflictError } from "@/lib/settings/errors";
import { replyRulesSchema } from "@/lib/settings/schemas";
import { settingsService } from "@/lib/settings/service";
import { requireSettingsContext } from "../_components/context";

const actionsFile = "settings/conversations/actions.ts";
const accessError = "Open the correct workspace as an administrator to manage reply settings.";
const latestIncomingText = {
    direction: "inbound",
    ...buildVisibleMessageSourceWhere(),
    body: { not: null, notIn: [""] },
    status: { notIn: ["failed", "draft", "undelivered", "scheduled"] },
    type: { notIn: ["NOTE", "TYPE_NOTE", "TYPE_ACTIVITY", "TYPE_CALL"] },
};

async function getReplySettingsAdmin(locationId: string) {
    const [{ app, access }, { actor }, active] = await Promise.all([requireSettingsContext(), auth(), resolveActiveLocation()]);
    if (actor || !access || !active.user || active.role !== "ADMIN" || access.role !== "ADMIN" ||
        active.location?.authRealm !== app || active.location.id !== locationId || access.locationId !== locationId) return null;
    return { app, userId: active.user.id };
}

function parseRules(app: ReplyRealm, rules: unknown): ReplyRules | null {
    const parsed = replyRulesSchema.safeParse(rules);
    if (!parsed.success) return null;
    const allowed = new Set(replySkills(app).map(skill => skill.id));
    const ids = [...parsed.data.disabledSkills, ...Object.keys(parsed.data.instructions)];
    return ids.every(id => allowed.has(id)) ? parsed.data : null;
}

function validVersion(version: number) {
    return Number.isSafeInteger(version) && version >= 0;
}

async function saveVersion(locationId: string, actorUserId: string, expectedVersion: number, payload: ReplyRules) {
    try {
        const saved = await settingsService.upsertDocument({
            ...replyDocument(locationId), actorUserId, expectedVersion, payload,
        });
        revalidatePath("/settings/conversations");
        return { success: true as const, version: saved.version };
    } catch (error) {
        return { success: false as const, error: error instanceof SettingsVersionConflictError
            ? "Someone changed the reply settings. Copy any unsaved edits and reload to review the latest version."
            : "Could not confirm the save. Your edits are still here." };
    }
}

export async function saveReplyRules(locationId: string, version: number, rules: ReplyRules) {
    await assertCrmActionAllowed(actionsFile, "saveReplyRules");
    const admin = await getReplySettingsAdmin(locationId);
    if (!admin) return { success: false as const, error: accessError };
    const payload = parseRules(admin.app, rules);
    if (!validVersion(version) || !payload) {
        return { success: false as const, error: "Check each skill, the reminder period and the 2,000 character limit per field." };
    }
    return saveVersion(locationId, admin.userId, version, payload);
}

function replyHistoryWhere(locationId: string) {
    return { ...replyDocument(locationId), operation: "UPSERT" as const };
}

export async function listReplyRuleHistory(locationId: string) {
    await assertCrmActionAllowed(actionsFile, "listReplyRuleHistory");
    if (!await getReplySettingsAdmin(locationId)) {
        return { success: false as const, error: accessError };
    }
    const rows = await db.settingsAuditLog.findMany({
        where: replyHistoryWhere(locationId), orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20,
        select: { id: true, createdAt: true },
    });
    return { success: true as const, entries: rows.map(row => ({ id: row.id, savedAt: row.createdAt.toISOString() })) };
}

async function readHistoryRules(locationId: string, app: ReplyRealm, historyId: string) {
    if (historyId === "defaults") return defaultReplyRules;
    if (typeof historyId !== "string" || !historyId || historyId.length > 128) return null;
    const entry = await db.settingsAuditLog.findFirst({
        where: { ...replyHistoryWhere(locationId), id: historyId }, select: { afterJson: true },
    });
    return parseRules(app, entry?.afterJson);
}

export async function previewReplyRuleVersion(locationId: string, historyId: string) {
    await assertCrmActionAllowed(actionsFile, "previewReplyRuleVersion");
    const admin = await getReplySettingsAdmin(locationId);
    if (!admin) return { success: false as const, error: accessError };
    const rules = await readHistoryRules(locationId, admin.app, historyId);
    return rules ? { success: true as const, rules }
        : { success: false as const, error: "This saved version is unavailable or uses rules this workspace cannot apply." };
}

export async function restoreReplyRuleVersion(locationId: string, expectedVersion: number, historyId: string) {
    await assertCrmActionAllowed(actionsFile, "restoreReplyRuleVersion");
    const admin = await getReplySettingsAdmin(locationId);
    if (!admin) return { success: false as const, error: accessError };
    if (!validVersion(expectedVersion)) return { success: false as const, error: "Reload to check the latest reply settings." };
    const rules = await readHistoryRules(locationId, admin.app, historyId);
    if (!rules) return { success: false as const, error: "This saved version is unavailable or uses rules this workspace cannot apply." };
    const saved = await saveVersion(locationId, admin.userId, expectedVersion, rules);
    return saved.success ? { ...saved, rules } : saved;
}

async function getPreviewConversationWhere(locationId: string) {
    const admin = await getReplySettingsAdmin(locationId);
    if (!admin) return null;
    const access = await getActiveContactsAccess(locationId);
    if (access?.role !== "ADMIN" || access.internalUserId !== admin.userId) return null;
    return {
        app: admin.app,
        where: {
            AND: buildConversationVisibilityWhere(access, "location"),
            deletedAt: null,
            location: { is: { authRealm: admin.app } },
            contact: { is: { locationId } },
        },
    };
}

export async function listReplyPreviewConversations(locationId: string) {
    await assertCrmActionAllowed(actionsFile, "listReplyPreviewConversations");
    const scope = await getPreviewConversationWhere(locationId);
    if (!scope) return { success: false as const, error: accessError };
    const rows = await db.conversation.findMany({
        where: { ...scope.where, messages: { some: latestIncomingText } },
        orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }], take: 25,
        select: { id: true, lastMessageAt: true, contact: { select: { name: true } } },
    });
    return { success: true as const, conversations: rows.map(row => ({
        id: row.id, label: row.contact.name?.trim() || "Unnamed contact", lastMessageAt: row.lastMessageAt.toISOString(),
    })) };
}

export async function getReplyPreviewMessage(locationId: string, conversationId: string) {
    await assertCrmActionAllowed(actionsFile, "getReplyPreviewMessage");
    const scope = await getPreviewConversationWhere(locationId);
    if (!scope) return { success: false as const, error: accessError };
    if (typeof conversationId !== "string" || !conversationId || conversationId.length > 128) {
        return { success: false as const, error: "Choose a conversation to check." };
    }
    const message = await db.message.findFirst({
        where: { ...latestIncomingText, conversation: { is: { ...scope.where, id: conversationId } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { body: true },
    });
    if (!message?.body?.trim()) return { success: false as const, error: "There is no incoming text to check in this conversation." };
    // The browser applies unsaved toggles, style and instructions to the match. The text stays on the server.
    const skillId = chooseReplySkill(scope.app, defaultReplyRules, message.body)?.id ?? null;
    return { success: true as const, skillId };
}

export async function listReplyProposals(locationId: string) {
    await assertCrmActionAllowed(actionsFile, "listReplyProposals");
    if (!await getReplySettingsAdmin(locationId)) return { success: false as const, error: accessError };
    const scope = { locationId, sourceFeature: "reply_rule" };
    const [pending, summary] = await Promise.all([
        db.agentFeedback.findMany({
            where: { ...scope, outcome: "pending" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: 20, select: { id: true, feedbackReason: true },
        }),
        db.agentFeedback.groupBy({
            by: ["outcome"], where: scope, _count: { _all: true },
        }),
    ]);
    const count = (outcome: string) => summary.find(row => row.outcome === outcome)?._count._all ?? 0;
    return { success: true as const, pending, approved: count("approved"), dismissed: count("dismissed") };
}

export async function reviewReplyProposal(locationId: string, proposalId: string, version: number, decision: "approve" | "dismiss") {
    await assertCrmActionAllowed(actionsFile, "reviewReplyProposal");
    const admin = await getReplySettingsAdmin(locationId);
    if (!admin || !validVersion(version) || typeof proposalId !== "string" ||
        (decision !== "approve" && decision !== "dismiss")) return { success: false as const, error: accessError };
    const approve = decision === "approve";
    const where = { id: proposalId, locationId, sourceFeature: "reply_rule", outcome: "pending" };
    try {
        const result = await db.$transaction(async tx => {
            const proposal = await tx.agentFeedback.findFirst({ where, select: { feedbackReason: true } });
            const text = proposal?.feedbackReason?.trim();
            if (!text || text.length > 400) throw new Error("Missing proposal");
            const claimed = await tx.agentFeedback.updateMany({
                where, data: { outcome: approve ? "approved" : "dismissed", sourceAction: admin.userId },
            });
            if (claimed.count !== 1) throw new Error("Already reviewed");
            if (!approve) return null;
            const key = replyDocument(locationId);
            const current = await settingsService.getDocument<ReplyRules>({ ...key, tx });
            const rules = current?.payload ?? defaultReplyRules;
            const style = [rules.style, text].filter(Boolean).join("\n");
            if (style.length > 2000) throw new RangeError();
            const saved = await settingsService.upsertDocument({
                ...key, tx, actorUserId: admin.userId, expectedVersion: version,
                payload: { ...rules, style }, requestId: proposalId,
            });
            return { style, version: saved.version };
        }, { isolationLevel: "Serializable" });
        revalidatePath("/settings/conversations");
        return { success: true as const, result };
    } catch (error) {
        return { success: false as const, error: error instanceof RangeError ?
            "Shorten and save the writing style before adding this rule. The limit is 2,000 characters." :
            "Could not confirm the review. Save any edits and reload to check the latest version." };
    }
}
