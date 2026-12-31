import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as crypto from "node:crypto";
import ts from "typescript";
import { z } from "zod";
import * as visibility from "@/lib/conversations/contact-assignment-access";
import * as sources from "@/lib/conversations/internal-message-visibility";
import * as outreach from "@/lib/conversations/outreach";
import * as replies from "@/lib/conversations/reply-rules";
import * as steps from "./_components/inbound-next-step";
import type { getConversationStarter } from "./starter-actions";

// Execute the production action with no database, provider, logging or storage port for customer input.
const script = ts.transpileModule(readFileSync("app/(main)/admin/conversations/starter-actions.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const actor = { userId: "account", internalUserId: "member", locationId: "brand", role: "MEMBER" };
const target = { locationId: "brand", accountId: "account", conversationId: "chat", contactId: "person", latestMessageId: null };
const incoming = {
    id: "latest", conversationId: "chat", createdAt: new Date("2026-12-30T12:00Z"), updatedAt: new Date("2026-12-30T12:00Z"),
    direction: "inbound", type: "TYPE_EMAIL", emailThreadId: "thread", body: "Can I view it Friday at 3 pm?",
};

function fixture(realm: replies.ReplyRealm = "substo", messages: typeof incoming[] = []) {
    const state = {
        authorized: true, blocked: false, messages, version: 1, reads: 0, samples: [] as string[],
        disabled: [] as string[], role: realm === "estio" ? "agency" : "product",
    };
    const ports: Record<string, unknown> = {
        "node:crypto": crypto, zod: { z },
        "@/lib/auth/crm-action-guard": { assertCrmActionAllowed(module: string, name: string) {
            assert.equal(module, "conversations/starter-actions.ts");
            assert.equal(name, "getConversationStarter");
        } },
        "@/lib/auth/request-realm": { getRequestAuthRealm: () => realm },
        "@/lib/contacts/active-location-access": {
            getActiveContactsAccess: () => actor,
            buildContactManageWhere: () => ({ locationId: actor.locationId, assignedUserId: actor.internalUserId }),
        },
        "@/lib/conversations/contact-assignment-access": visibility,
        "@/lib/conversations/internal-message-visibility": sources,
        "@/lib/conversations/outreach": outreach,
        "@/lib/conversations/outreach-guard": { outreachHoldReason(input: Record<string, string>) {
            assert.equal(input.actorUserId, "member");
            assert.equal(input.contactId, "person");
            assert.equal(input.conversationId, "chat");
            assert.equal(input.body, undefined);
            return state.blocked ? "Contact restricted" : null;
        } },
        "@/lib/conversations/reply-guidance": { readReplyRules(locationId: string) {
            assert.equal(locationId, "brand");
            state.reads++;
            return { version: state.version, payload: { ...replies.defaultReplyRules, style: "private team style",
                instructions: { support: "private guidance" }, setup: { role: state.role, profileVersion: 1 } } };
        } },
        "@/lib/conversations/reply-rules": {
            heldIssue: replies.heldIssue,
            chooseReplySkill: replies.chooseReplySkill,
            replyEnquiry: replies.replyEnquiry,
            replyStarter(app: replies.ReplyRealm, rules: replies.ReplyRules, sample: string) {
                state.samples.push(sample);
                return replies.replyStarter(app, rules, sample);
            },
        },
        "./_components/inbound-next-step": steps,
        "@/lib/db": { default: {
            conversation: { findFirst({ where, select }: any) {
                assert.equal(where.locationId, "brand");
                assert.equal(where.location.is.authRealm, realm);
                assert.equal(where.contact.is.locationId, "brand");
                assert.equal(where.contact.is.assignedUserId, "member");
                assert.equal(where.deletedAt, null);
                assert.equal(where.archivedAt, null);
                assert.equal(where.status.not, "closed");
                assert.deepEqual(select.messages.where, sources.buildVisibleMessageSourceWhere());
                if (where.messages) {
                    assert.equal(where.messages.none.direction, "inbound");
                    if (state.messages.some(m => m.direction === "inbound" && m.body)) return null;
                }
                if (!state.authorized || where.id !== "chat" || where.contactId !== "person") return null;
                return { id: "chat", contactId: "person", contact: { assignedUserId: "member" }, messages: state.messages };
            } },
            aiSkillPolicy: { findMany: () => state.disabled.map(skillId => ({ skillId })) },
        } },
    };
    const api = {} as { getConversationStarter: typeof getConversationStarter };
    runInNewContext(script, { exports: api, require: (id: string) => {
        assert.ok(Object.hasOwn(ports, id), "Unexpected dependency " + id);
        return ports[id];
    } });
    return { state, get: api.getConversationStarter };
}

test("a forged participant, wrong actor, removed assignment and stale or ambiguous timeline fail before rules", async () => {
    const { state, get } = fixture();
    for (const change of [{ accountId: "other" }, { locationId: "other" }, { contactId: "other" }, { conversationId: "other" },
        { enquiry: " " }, { enquiry: "x".repeat(8001) }, { latestMessageId: "wrong" }]) {
        assert.equal(await get({ ...target, enquiry: "sample", ...change }), null);
    }
    state.authorized = false;
    assert.equal(await get({ ...target, enquiry: "sample" }), null);
    state.authorized = true;
    state.messages = [incoming];
    assert.equal(await get({ ...target, latestMessageId: "latest", enquiry: "sample" }), null);
    state.messages = [incoming, { ...incoming, id: "second" }];
    assert.equal(await get({ ...target, latestMessageId: "latest" }), null);
    state.messages = [{ ...incoming, conversationId: "other" }];
    assert.equal(await get({ ...target, latestMessageId: "latest" }), null);
    assert.equal(state.reads, 0);
});

test("Substo temporary input returns an editable starter without private data and rechecks restrictions", async () => {
    const { get, state } = fixture();
    const input = { ...target, enquiry: "Can I turn a reference into an original script on my Mac? private sample" };
    const result = await get(input);
    assert.ok(result?.reply);
    assert.equal(result.brief, null);
    assert.doesNotMatch(JSON.stringify(result), /private|profileVersion|disabledSkills/);
    state.version++;
    assert.notEqual((await get(input))?.revision, result.revision);
    state.blocked = true;
    assert.equal((await get(input))?.blocked, "Contact restricted");
    state.blocked = false;
    assert.ok((await get({ ...input, enquiry: "Stop contacting me" }))?.blocked);
    assert.deepEqual(state.samples, [input.enquiry, input.enquiry]);
});

test("Estio retains same-thread inbound facts and respects role and policy", async () => {
    const prior = { ...incoming, id: "prior", createdAt: new Date("2026-12-30T11:00Z"), body: "Villa 42." };
    const { get, state } = fixture("estio", [incoming, prior, { ...prior, id: "sent", direction: "outbound" },
        { ...prior, id: "other", emailThreadId: "other", body: "Villa 79." }]);
    const input = { ...target, latestMessageId: incoming.id };
    const agency = await get(input);
    assert.equal(state.samples[0], "Villa 42.\nCan I view it Friday at 3 pm?");
    assert.equal(agency && "skillId" in agency && agency.skillId, "viewing_management");
    assert.match(agency?.reply ?? "", /Villa 42/);
    assert.match(agency?.reply ?? "", /Friday at 3 pm/);
    assert.match(agency?.brief?.next ?? "", /agent/);
    assert.ok(agency?.reply);
    assert.doesNotMatch(agency.reply, /79/);
    state.messages = [{ ...incoming, body: "Can Estio help my agents arrange viewings?" }];
    state.role = "product";
    const product = await get(input);
    assert.equal(product && "skillId" in product && product.skillId, "product_help");
    assert.equal(product?.brief?.proposal, null);
    assert.match(product?.brief?.next ?? "", /product support/);
    assert.match(product?.reply ?? "", /software/);
    state.role = "agency";
    state.disabled = ["viewing_management"];
    const disabled = await get(input);
    assert.equal(disabled && "skillId" in disabled && disabled.skillId, null);
    assert.equal(disabled?.brief?.proposal, null);
});

test("an older viewing cannot decide an unrelated enquiry", async () => {
    const { get } = fixture("estio", [{ ...incoming, body: "Which office should I contact?" },
        { ...incoming, id: "prior", createdAt: new Date("2026-12-29T11:00Z"), body: "Can I book a viewing on Friday?" }]);
    const result = await get({ ...target, latestMessageId: "latest" });
    assert.equal(result?.reply, "");
    assert.equal(result.brief?.proposal, null);
});

test("Substo creator asks for missing ad rights and flags a quote for staff", async () => {
    const { get, state } = fixture();
    state.role = "creator";
    const result = await get({ ...target, enquiry: "Two videos, 30 days of usage rights. What are your rates?" });
    assert.match(result?.reply ?? "", /paid ads/i);
    assert.match(result?.next ?? "", /quote/i);
});

test("an outreach hold preserves the separate service request without preparing a reply", async () => {
    for (const [body, expected] of [
        ["Stop texting me. Is there a way to track the parcel online instead?", /tracking/],
        ["Please stop emailing me. My account is broken.", /account issue/],
        ["Please stop contacting me by SMS, email and phone. My invoice needs correcting.", /billing issue/],
    ] as const) {
        const { get, state } = fixture("substo", [{ ...incoming, body }]);
        state.blocked = true;
        const result = await get({ ...target, latestMessageId: incoming.id });
        assert.ok(result?.blocked);
        assert.equal(result.reply, "");
        assert.equal(result.revision, null);
        assert.equal(result.brief?.proposal, null);
        assert.match(result.brief?.next ?? "", expected);
        assert.match(result.brief?.next ?? "", /hold/);
    }
});
