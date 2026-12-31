"use server";

import { createHash } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { approvedCollection, customerAnswerDocument } from "@/lib/conversations/customer-answers";
import { outreachHoldReason } from "@/lib/conversations/outreach-guard";
import { settingsService } from "@/lib/settings/service";
import { getConversationStarter, type StarterRequest } from "./starter-actions";

type Selection = { revision: string; index: number };

// Return the topic list first. A selection is valid only for this exact collection and conversation.
export async function lookupCustomerAnswers(target: StarterRequest, sessionId: string, selection?: Selection) {
    await assertCrmActionAllowed("conversations/customer-answer-actions.ts", "lookupCustomerAnswers");
    const state = await auth();
    if (state.actor || !state.userId || state.userId !== target?.accountId || !state.sessionId ||
        state.sessionId !== sessionId || !target.latestMessageId || target.enquiry !== undefined) return null;
    const { locationId, contactId, conversationId } = target;
    const access = await getActiveContactsAccess(locationId);
    if (!access || access.userId !== state.userId || access.locationId !== locationId) return null;
    const app = await getRequestAuthRealm();
    const key = customerAnswerDocument(locationId);
    const doc = await settingsService.getDocument(key);
    if (!doc || doc.schemaVersion !== 1) return null;
    const data = approvedCollection(doc.payload, app, locationId);
    if (!data || Date.parse(data.expiresAt) <= Date.now()) return null;

    // Check access, assignment, restrictions and the inbound message after loading the source.
    const starter = await getConversationStarter(target);
    if (!starter?.revision || starter.blocked || !starter.brief) return null;
    const revision = createHash("sha256").update(JSON.stringify([sessionId, starter.revision, doc.version, data])).digest("hex");
    const topics = data.entries.map(row => row.topic);
    const source = { revision, topics, version: doc.version, approvedAt: data.approvedAt, expiresAt: data.expiresAt };
    let answer = null;
    if (selection !== undefined) {
        if (selection?.revision !== revision || !Number.isSafeInteger(selection.index)) return null;
        const entry = data.entries[selection.index];
        if (!entry) return null;
        // A manual copy has no verified destination. Check all channels and the actual answer for a declined quote.
        if (await outreachHoldReason({
            locationId, contactId, conversationId, actorUserId: access.internalUserId, body: entry.text,
        })) return null;
        answer = { index: selection.index, text: entry.text };
    }
    const current = await settingsService.getDocument(key);
    if (current?.version !== doc.version || current.schemaVersion !== 1 ||
        JSON.stringify(approvedCollection(current.payload, app, locationId)) !== JSON.stringify(data) ||
        Date.parse(data.expiresAt) <= Date.now()) return null;
    return { ...source, answer };
}
