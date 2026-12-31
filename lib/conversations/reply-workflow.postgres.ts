// Run via bash scripts/test-conversation-reply-workflow.sh. No actual provider account.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test, { after } from "node:test";
import { checkSoftwareInbox } from "./reply-workflow-browser";
import type { ReplyRules } from "./reply-rules";

const { NODE_ENV, DATABASE_URL, DIRECT_URL, WORKFLOW_ROLE, CODEX_CLI_PATH, PROMPT_FILE, HOME } = process.env;
assert.equal(NODE_ENV, "test");
assert.match(HOME!, /^\/tmp\/reply-workflow\.\w+$/);
assert.equal(DATABASE_URL, "postgresql://workflow_test@localhost:57344/postgres?host=" + HOME + "&connection_limit=3");
assert.equal(DIRECT_URL, DATABASE_URL);
assert.equal(CODEX_CLI_PATH, HOME + "/fixture-cli");
assert.ok(WORKFLOW_ROLE === "admin" || WORKFLOW_ROLE === "member");
assert.equal(PROMPT_FILE, HOME + "/" + WORKFLOW_ROLE + ".jsonl");
global.fetch = async () => { throw new Error("No external HTTP in the reply workflow"); };

let workspace = "", host = "", accountId = "";
function stub(path: string, exports: object) {
    require.cache[require.resolve(path)] = { exports, loaded: true } as NodeModule;
}
// Simulate only the request boundary. Membership, assignments and action guards run against real SQL.
stub("server-only", {});
stub("@clerk/nextjs/server", { auth: async () => ({ userId: accountId, actor: null }) });
stub("next/headers", {
    headers: async () => new Headers({ host }),
    cookies: async () => ({ get: (name: string) => name === "active_location_id" ? { value: workspace } : undefined }),
});
stub("next/cache", { revalidatePath() {}, unstable_cache: (f: unknown) => f });

const db: typeof import("@/lib/db").default = require("@/lib/db").default;
const { settingsService } = require("@/lib/settings/service") as typeof import("@/lib/settings/service");
const { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } = require("@/lib/settings/constants") as typeof import("@/lib/settings/constants");
const { readReplyRules } = require("./reply-guidance") as typeof import("./reply-guidance");
const { defaultReplyRules, replyStarter } = require("./reply-rules") as typeof import("./reply-rules");
const { saveReplyRules, testReplySample, getReplyPreviewMessage } = require("@/app/(main)/settings/conversations/actions") as typeof import("@/app/(main)/settings/conversations/actions");
const { getConversationStarter } = require("@/app/(main)/admin/conversations/starter-actions") as typeof import("@/app/(main)/admin/conversations/starter-actions");
const { generateComposerAIDraft } = require("@/app/(main)/admin/conversations/actions") as typeof import("@/app/(main)/admin/conversations/actions");

const prompts = (): string[] => existsSync(PROMPT_FILE!) ? readFileSync(PROMPT_FILE!, "utf8").trim().split("\n").map(row => JSON.parse(row)) : [];
const scenarios = [
    { app: "estio", role: "product", skill: "product_help", browser: true, messages: ["Can tenants get viewing reminders by SMS?"] },
    { app: "substo", role: "product", skill: "product_help", browser: true, messages: ["Can I export daily bookings to a spreadsheet without an integration?"] },
    { app: "estio", role: "agency", skill: "viewing_management", messages: ["Villa 42.", "Can I view it Friday at 3 pm?"] },
    { app: "estio", role: "product", skill: "product_help", messages: ["Can Estio help my agents arrange viewings?"] },
    { app: "substo", role: "product", skill: "product_help", messages: ["Can I turn a reference into an original script on my Mac?"] },
    { app: "substo", role: "creator", skill: "partnership", messages: ["Two videos, 30 days of usage rights.", "What are your rates?"] },
] as const;

async function connect(id: string) {
    const scope = { scopeType: "USER" as const, scopeId: id, actorUserId: id, domain: SETTINGS_DOMAINS.USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS };
    await settingsService.upsertDocument({ ...scope, expectedVersion: 0, payload: {
        enabled: true, health: "connected", credentialKind: "managed_chatgpt", verifiedAt: new Date().toISOString(), preferMyConnection: true,
    } });
    await settingsService.setSecret({ ...scope, secretKey: SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE, plaintext: '{"fixture":true}' });
}

after(async () => db.$disconnect());
for (const scenario of scenarios) {
    const { app, role, skill, messages } = scenario;
    const browser = "browser" in scenario;
    const id = app + "-" + role + (browser ? "-browser" : "");
    const contactId = "contact-" + id, conversationId = "chat-" + id;
    const sample = messages.join("\n");
    const rules: ReplyRules = { ...defaultReplyRules, setup: { role, profileVersion: 1 }, style: "Style for " + id, instructions: { [skill]: "Procedure for " + id } };
    test(WORKFLOW_ROLE + " / " + id, async () => {
        workspace = id;
        host = app === "estio" ? "estio.co" : "substo.com";
        accountId = "clerk-" + WORKFLOW_ROLE + "-" + id;
        const memberId = "member-" + id;
        const source = { locationId: id, accountId, conversationId, contactId, latestMessageId: conversationId + "-" + messages.length };
        const before = prompts().length;
        if (WORKFLOW_ROLE === "admin") {
            await db.location.create({ data: { id, name: "Team " + id, authRealm: app } });
            for (const kind of ["admin", "member"]) {
                const userId = kind + "-" + id, clerkId = "clerk-" + userId;
                await db.user.create({ data: {
                    id: userId, email: userId + "@example.test", authRealm: app, clerkId,
                    locations: { connect: { id } },
                    locationRoles: { create: { locationId: id, role: kind === "admin" ? "ADMIN" : "MEMBER" } },
                } });
                await db.$executeRawUnsafe("INSERT INTO access_request VALUES ($1,$2,'active')", app, clerkId);
                if (!browser && kind === "admin") await connect(userId);
            }
            await db.contact.create({ data: { id: contactId, locationId: id, assignedUserId: memberId, status: "active", notes: "PRIVATE-NOTES" } });
            await db.conversation.create({ data: { id: conversationId, locationId: id, contactId } });
            for (const [index, body] of ["PRIVATE-NOTE", ...messages].entries()) {
                await db.message.create({ data: {
                    conversationId, id: conversationId + "-" + index, type: index ? "SMS" : "TYPE_NOTE", status: "read",
                    createdAt: new Date(Date.UTC(2026, 11, 12, 12, index)), direction: "inbound", body,
                } });
            }
        }
        if (browser) {
            const { payload, version } = await readReplyRules(id);
            if (WORKFLOW_ROLE === "admin") {
                assert.equal(version, 0);
                await checkSoftwareInbox(app, source, { admin: true, initial: payload, version, save: saveReplyRules });
            } else {
                assert.equal(version, 1);
                assert.equal(payload.setup?.role, "product");
                assert.ok(payload.style.trim());
                await checkSoftwareInbox(app, source, { admin: false, starter: getConversationStarter });
            }
            assert.equal(prompts().length, before);
            assert.equal(await db.message.count({ where: { conversationId, direction: "outbound" } }), 0);
            return;
        }
        if (WORKFLOW_ROLE === "admin") {
            assert.deepEqual(await saveReplyRules(id, 0, rules), { success: true, version: 1 });
            assert.deepEqual(await getReplyPreviewMessage(id, conversationId, rules.setup), { success: true, skillId: skill });
            if (role !== "agency") {
                const result = await testReplySample(id, rules, sample);
                assert.ok(result.success);
                assert.equal(prompts().length, before + 1);
                const prompt = prompts().at(-1)!;
                assert.ok(prompt.includes(rules.style) && prompt.includes(rules.instructions[skill]));
                assert.deepEqual(JSON.parse(prompt.split("\nUser input:\n").at(-1)!), { sample });
            }
            return;
        }
        assert.deepEqual(await readReplyRules(id), { payload: rules, version: 1, schemaVersion: 1 });
        assert.equal((await saveReplyRules(id, 1, { ...rules, style: "Unauthorized" })).success, false);
        const starter = await getConversationStarter(source);
        assert.ok(starter && "skillId" in starter && starter.brief);
        const basic = replyStarter(app, rules, sample);
        assert.equal(prompts().length, before);
        // There is no property-import queue in the disposable PostgreSQL fixture.
        const draft = (baseDraft?: string) => generateComposerAIDraft(conversationId, contactId,
            baseDraft ? "Make this shorter" : undefined, undefined,
            { channel: "SMS", baseDraft, ignorePendingPropertyImport: true });
        if (role === "agency") {
            assert.equal(starter.skillId, skill);
            assert.equal(starter.reply, basic.reply);
            assert.match(starter.reply, /Friday at 3 pm.*Villa 42/);
            assert.match(starter.brief.next, /agent/);
            const result = await draft();
            assert.equal(prompts().length, before);
            assert.match(result.draft ?? "", /Friday at 3 pm/);
            assert.match(result.draft ?? "", /Villa 42/);
            assert.match(result.draft ?? "", /check|need to confirm/i);
            assert.doesNotMatch(result.draft ?? "", /booked|confirmed|I can confirm/);
            assert.equal(await db.message.count({ where: { conversationId, direction: "outbound" } }), 0);
            return;
        }
        await assert.rejects(draft(), /ChatGPT|connect|route|available/i);
        assert.equal(prompts().length, before);
        await connect(memberId);
        for (const baseDraft of [undefined, "My own editable draft"]) {
            const result = await draft(baseDraft);
            assert.equal(result.draft, "Synthetic reply for staff review.");
            assert.ok("requiresHumanApproval" in result && result.requiresHumanApproval);
            const prompt = prompts().at(-1)!;
            assert.ok(prompt.includes(rules.style));
            assert.doesNotMatch(prompt, /PRIVATE-NOTE/);
            const data = JSON.parse(prompt.split("\nUser input:\n").at(-1)!);
            assert.deepEqual(data.messages.map((m: { body: string }) => m.body), messages);
            assert.equal(data.currentDraft, baseDraft);
            if (baseDraft) assert.match(data.operatorRequest, /Make this shorter/);
            if (role === "product") assert.match(prompt, /support software users/);
            if (role === "creator") {
                assert.match(prompt, /represent a creator/);
                if (!baseDraft) {
                    assert.match(prompt, /at most one missing detail/);
                    assert.match(prompt, /whether usage includes paid ads/);
                }
            }
        }
        assert.equal(prompts().length, before + 2);
        assert.equal(await db.aiUsage.count({ where: { userId: memberId, locationId: id, provider: "chatgpt_subscription", estimatedCostUsd: 0 } }), 2);
        assert.equal(await db.agentExecution.count({ where: { locationId: id, conversationId } }), 2);
        assert.equal(await db.message.count({ where: { conversationId, direction: "outbound" } }), 0);
        await db.contact.update({ where: { id: contactId }, data: { assignedUserId: null } });
        assert.equal(await getConversationStarter(source), null);
        await assert.rejects(draft(), /Unauthorized/);
        assert.equal(prompts().length, before + 2);
        assert.equal(starter.skillId, skill);
        assert.equal(starter.reply, basic.reply);
        assert.equal(starter.brief.next, basic.next);
        assert.ok(prompts()[before].includes(rules.instructions[skill]));
    });
}
