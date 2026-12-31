"use server";

import { createHash } from "node:crypto";
import { z } from "zod";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { buildContactManageWhere, getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { buildConversationVisibilityWhere } from "@/lib/conversations/contact-assignment-access";
import { buildVisibleMessageSourceWhere, draftMessageWhere } from "@/lib/conversations/internal-message-visibility";
import { outreachHoldReason } from "@/lib/conversations/outreach-guard";
import { outreachDecision } from "@/lib/conversations/outreach";
import { readReplyRules } from "@/lib/conversations/reply-guidance";
import { chooseReplySkill, replyEnquiry, replyStarter, type ReplyRules } from "@/lib/conversations/reply-rules";
import db from "@/lib/db";
import { conversationBrief } from "./_components/inbound-next-step";

const id = z.string().min(1).max(256);
const request = z.object({
    locationId: id, accountId: id, conversationId: id, contactId: id, latestMessageId: id.nullable(),
    channel: z.enum(["SMS", "Email", "WhatsApp", "SMS_RELAY"]).optional(),
    enquiry: z.string().max(8000).trim().min(1).optional(),
}).strict();

export type StarterRequest = z.infer<typeof request>;

// Pasted input must never enter draft generation, prompt history, tasks or message storage.
export async function getConversationStarter(input: StarterRequest) {
    await assertCrmActionAllowed("conversations/starter-actions.ts", "getConversationStarter");
    const parsed = request.safeParse(input);
    if (!parsed.success) return null;
    const { accountId, locationId, conversationId, contactId, latestMessageId, enquiry, channel } = parsed.data;
    const access = await getActiveContactsAccess(locationId);
    if (!access || access.userId !== accountId || access.locationId !== locationId) return null;
    const realm = await getRequestAuthRealm();
    const chat = await db.conversation.findFirst({
        where: {
            ...buildConversationVisibilityWhere(access, "location"),
            id: conversationId, contactId, contact: { is: buildContactManageWhere(access) },
            location: { is: { authRealm: realm } }, deletedAt: null, archivedAt: null, status: { not: "closed" },
            ...(enquiry ? { messages: { none: {
                ...draftMessageWhere(), direction: "inbound", body: { not: null, notIn: [""] },
            } } } : {}),
        },
        select: {
            id: true, contactId: true, replyLanguageOverride: true, currentLanguage: true,
            contact: { select: { assignedUserId: true, preferredLang: true } },
            messages: {
                where: buildVisibleMessageSourceWhere(), orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 6,
                select: { id: true, conversationId: true, createdAt: true, updatedAt: true, direction: true, type: true, body: true, emailThreadId: true },
            },
        },
    });
    if (!chat || (chat.messages[0]?.id ?? null) !== latestMessageId ||
        chat.messages.some(m => m.conversationId !== conversationId) ||
        (chat.messages.length > 1 && chat.messages[0].createdAt.getTime() === chat.messages[1].createdAt.getTime())) return null;

    const stop = enquiry && outreachDecision(enquiry);
    const blocked = stop && (stop.broad || stop.channels.length || stop.review || stop.quoteDeclined)
        ? "Review the contact’s request with your team before replying."
        : await outreachHoldReason({
            locationId, conversationId, contactId, actorUserId: access.internalUserId,
            channel: realm === "estio" ? channel : null,
        });
    if (blocked) {
        // Preserve the staff work without offering an alternative channel or a draft.
        const message = enquiry ?? chat.messages[0]?.body ?? "";
        const issue = /\b(?:track(?:ing)?|parcel|shipment|missing order)\b/i.test(message)
            ? "Check order tracking internally."
            : /\b(?:invoice|billing|payment)\b/i.test(message)
            ? "Review the billing issue internally."
            : /\b(?:account|broken|log in|sign in|password|error)\b/i.test(message)
            ? "Review the account issue with support."
            : null;
        const next = issue ? issue + " Keep outreach on hold." : blocked;
        return {
            blocked, reply: "", next, revision: null,
            brief: { missing: issue ? blocked : "Check contact restrictions.", next, proposal: null },
        };
    }

    const { payload, version } = await readReplyRules(locationId);
    const policies = realm === "estio" ? await db.aiSkillPolicy.findMany({
        where: { locationId, enabled: false }, select: { skillId: true }, orderBy: { skillId: "asc" },
    }) : [];
    const rules: ReplyRules = { ...payload, disabledSkills: [...payload.disabledSkills, ...policies.map(p => p.skillId)] };
    const revision = createHash("sha256").update(JSON.stringify([
        realm, accountId, locationId, conversationId, contactId, channel, chat.contact, chat.replyLanguageOverride, chat.currentLanguage,
        version, rules.disabledSkills, chat.messages.map(m => [m.id, m.updatedAt]),
    ])).digest("hex");
    if (enquiry) {
        const { reply, next } = replyStarter(realm, rules, enquiry);
        return { reply, next, revision, brief: null, blocked: null };
    }

    const thread = { id: chat.id, contactId: chat.contactId, status: "open" as const };
    const latest = chat.messages[0];
    if (!latest || latest.direction !== "inbound") return null;
    const messages = chat.messages
        .filter(m => m.direction === "inbound" && m.type === latest.type && m.emailThreadId === latest.emailThreadId)
        .map(m => ({
            id: m.id, conversationId: m.conversationId, contactId, dateAdded: m.createdAt.toISOString(),
            type: m.type, body: m.body ?? "", direction: "inbound" as const,
        }));
    const brief = conversationBrief(thread, messages, realm, rules);
    if (!brief) return null;
    const sample = replyEnquiry(realm, rules, chat.messages);
    const job = chooseReplySkill(realm, rules, sample);
    const { reply, next, missing } = replyStarter(realm, rules, sample);
    return {
        reply, next, revision, blocked: null, skillId: job?.id ?? null,
        brief: { missing: missing ?? brief.missing, next: reply ? next : brief.next, proposal: job?.id === "viewing_management" && realm === "estio" ? "viewing" as const : brief.proposal },
    };
}
