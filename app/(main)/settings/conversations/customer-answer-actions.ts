"use server";

import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { answerCollection, approvedCollection, customerAnswerDocument, type AnswerChange } from "@/lib/conversations/customer-answers";
import { SettingsVersionConflictError } from "@/lib/settings/errors";
import { settingsService } from "@/lib/settings/service";
import { requireSettingsContext } from "../_components/context";

const file = "settings/conversations/customer-answer-actions.ts";
const change = z.discriminatedUnion("action", [
    z.object({ action: z.literal("approve"), collection: answerCollection }).strict(),
    z.object({ action: z.literal("revoke") }).strict(),
]);

async function admin(locationId: string, sessionId: string) {
    const [state, active, { app, access }] = await Promise.all([auth(), resolveActiveLocation(), requireSettingsContext()]);
    if (state.actor || !state.sessionId || state.sessionId !== sessionId || !state.userId ||
        active.status !== "authorized" || active.role !== "ADMIN" || active.user?.clerkId !== state.userId ||
        active.location?.authRealm !== app || active.location.id !== locationId ||
        access?.userId !== state.userId || access.role !== "ADMIN" || access.locationId !== locationId) return null;
    return { app, actorUserId: active.user.id };
}

export async function getCustomerAnswers(locationId: string, sessionId: string) {
    await assertCrmActionAllowed(file, "getCustomerAnswers");
    const actor = await admin(locationId, sessionId);
    if (!actor) return null;
    const doc = await settingsService.getDocument(customerAnswerDocument(locationId));
    // Keep expired text available to administrators for review and explicit reapproval.
    if (doc && doc.schemaVersion !== 1) return null;
    const approved = approvedCollection(doc?.payload, actor.app, locationId);
    return {
        version: doc?.version ?? 0,
        collection: approved ? { entries: approved.entries, expiresAt: approved.expiresAt } : null,
    };
}

export async function saveCustomerAnswers(locationId: string, sessionId: string, version: number, input: AnswerChange) {
    await assertCrmActionAllowed(file, "saveCustomerAnswers");
    const actor = await admin(locationId, sessionId);
    if (!actor || !Number.isSafeInteger(version) || version < 0) return { error: "Reopen settings as an administrator." };
    const parsed = change.safeParse(input);
    if (!parsed.success) return { error: "Check each answer and give each topic a different name." };
    const decision = parsed.data;
    const now = new Date();
    if (decision.action === "approve" && Date.parse(decision.collection.expiresAt) <= now.getTime()) {
        return { error: "Choose an expiry date in the future." };
    }
    const payload = decision.action === "revoke" ? { status: "revoked" as const } : {
        ...decision.collection, status: "approved" as const, audience: "customers" as const,
        approvedBy: actor.actorUserId, approvedAt: now.toISOString(), app: actor.app, locationId,
    };
    try {
        const saved = await settingsService.upsertDocument({
            ...customerAnswerDocument(locationId), payload, expectedVersion: version, actorUserId: actor.actorUserId,
        });
        return { version: saved.version };
    } catch (error) {
        return { error: error instanceof SettingsVersionConflictError
            ? "Someone changed the answers. Reopen this panel to review the latest version."
            : "Could not confirm the change. Reopen this panel to check." };
    }
}
