import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";
import * as answers from "@/lib/conversations/customer-answers";
import { validateSettingsPayload } from "@/lib/settings/schemas";
import { SettingsVersionConflictError } from "@/lib/settings/errors";
import { isSubstoCrmAction } from "@/lib/auth/substo-crm-actions";
import * as replies from "@/lib/conversations/reply-rules";
import * as outreach from "@/lib/conversations/outreach";
import * as visibility from "@/lib/conversations/contact-assignment-access";
import * as sources from "@/lib/conversations/internal-message-visibility";
import * as steps from "./_components/inbound-next-step";
import type * as Starter from "./starter-actions";
import type * as Admin from "../../settings/conversations/customer-answer-actions";
import type * as Inbox from "./customer-answer-actions";

// Execute the production actions with synthetic identity, conversation and settings ports only.
export function fixture(app: "estio" | "substo", inbound?: { body: string; rules: replies.ReplyRules }) {
    const state = {
        role: "ADMIN", app, actor: false, allowed: true, blocked: false, revision: "chat-1",
        version: 0, payload: {} as Record<string, unknown>, revokeDuringCheck: false,
    };
    const ports: Record<string, unknown> = {
        zod: { z }, "node:crypto": crypto,
        "@clerk/nextjs/server": { auth: () => ({ sessionId: "session", userId: "account", actor: state.actor }) },
        "@/lib/auth/active-location": { resolveActiveLocation: () => ({
            status: "authorized", role: state.role, user: { id: "local", clerkId: "account" },
            location: { id: "workspace", authRealm: app },
        }) },
        "../_components/context": { requireSettingsContext: () => ({
            app: state.app, access: { userId: "account", role: state.role, locationId: "workspace" },
        }) },
        "@/lib/auth/request-realm": { getRequestAuthRealm: () => state.app },
        "@/lib/auth/crm-action-guard": { assertCrmActionAllowed(module: string, name: string) {
            assert.ok(isSubstoCrmAction(module, name), name);
        } },
        "@/lib/contacts/active-location-access": { buildContactManageWhere: () => ({ assignedUserId: "local" }), getActiveContactsAccess: () =>
            state.allowed && { locationId: "workspace", userId: "account", internalUserId: "local" } },
        "@/lib/conversations/customer-answers": answers,
        "@/lib/settings/errors": { SettingsVersionConflictError },
        "@/lib/settings/service": { settingsService: {
            getDocument(key: object) {
                assert.deepEqual(key, { scopeType: "LOCATION", scopeId: "workspace", domain: "location.customer_answers" });
                return state.version ? { payload: state.payload, version: state.version, schemaVersion: 1 } : null;
            },
            upsertDocument({ expectedVersion, actorUserId, payload, ...key }: any) {
                assert.deepEqual(key, answers.customerAnswerDocument("workspace"));
                assert.equal(actorUserId, "local");
                if (expectedVersion !== state.version) throw new SettingsVersionConflictError(expectedVersion, state.version);
                state.payload = validateSettingsPayload(key.domain, payload);
                return { version: ++state.version };
            },
        } },
        "./starter-actions": { getConversationStarter: (scope: Parameters<typeof Inbox.lookupCustomerAnswers>[0]) =>
            scope.latestMessageId === "in" && scope.contactId === "contact" && state.allowed
                ? { revision: state.revision, brief: { next: "PRIVATE-NOTES" }, reply: "STAFF-KNOWLEDGE", blocked: state.blocked }
                : null },
        "@/lib/conversations/outreach-guard": { outreachHoldReason({ body, actorUserId }: any) {
            assert.equal(actorUserId, "local");
            if (state.revokeDuringCheck) { state.payload = { status: "revoked" }; state.version++; }
            return body.includes("quote") ? "declined" : null;
        } },
    };
    function load<T>(path: string) {
        const source = readFileSync(path, "utf8");
        const script = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
        const api = {} as T;
        runInNewContext(script.outputText, { exports: api, require(id: string) {
            assert.ok(Object.hasOwn(ports, id), "Unexpected dependency " + id);
            return ports[id];
        } });
        return api;
    }
    const inbox = "app/(main)/admin/conversations/";
    // The parity suite runs the actual starter and hold decision against an isolated thread.
    if (inbound) {
        const now = new Date();
        const messages = [{ id: "in", body: inbound.body, type: "TYPE_EMAIL", direction: "inbound",
            conversationId: "chat", emailThreadId: "thread", createdAt: now, updatedAt: now }];
        const chat = { id: "chat", contactId: "contact", contact: { assignedUserId: "local", tags: [] }, messages };
        Object.assign(ports, {
            "@/lib/conversations/contact-assignment-access": visibility, "./contact-assignment-access": visibility,
            "@/lib/conversations/internal-message-visibility": sources, "./internal-message-visibility": sources,
            "@/lib/conversations/outreach": outreach, "./outreach": outreach,
            "@/lib/conversations/reply-rules": replies, "./_components/inbound-next-step": steps,
            "@/lib/conversations/reply-guidance": { readReplyRules: () => ({ payload: inbound.rules, version: 1 }) },
            "@/lib/db": { default: {
                conversation: { findFirst: () => chat }, message: { findMany: () => messages },
                userLocationRole: { findFirst: () => ({ role: state.role }) }, aiSkillPolicy: { findMany: () => [] },
                $queryRaw: () => [{ active: false }], // Read history without writing restriction events.
            } },
        });
        ports["@/lib/conversations/outreach-guard"] = load("lib/conversations/outreach-guard.ts");
        ports["./starter-actions"] = load<typeof Starter>(inbox + "starter-actions.ts");
    }
    const admin = load<typeof Admin>("app/(main)/settings/conversations/customer-answer-actions.ts");
    const { lookupCustomerAnswers } = load<typeof Inbox>(inbox + "customer-answer-actions.ts");
    return { state, ...admin, lookupCustomerAnswers, starter: (ports["./starter-actions"] as typeof Starter).getConversationStarter };
}
