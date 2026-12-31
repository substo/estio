import test from "node:test";
import assert from "node:assert/strict";

// Isolate the HTTP entry point, but keep the access predicates, language resolver,
// shared workflow contract and CRM text adapter in the path to the fake subscription.
test("composer authorization precedes provider work and Substo only drafts for review", async t => {
    function stub(path: string, exports: object) {
        const key = require.resolve(path);
        const previous = require.cache[key];
        require.cache[key] = { exports, loaded: true } as NodeModule;
        t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
    }
    stub("@/lib/conversations/outreach-guard", { outreachHoldReason: async () => null });
    const location = { id: "team", authRealm: "substo", name: "Bakery", ghlRefreshToken: "unused", ghlAccessToken: "unused", ghlLocationId: "external" };
    const calls: string[] = [];
    let assigned = "member";
    let linked = false;
    let revoke = false;
    let pending = false;
    let product = false;
    let stale = false;
    let version = 1;
    stub("@/lib/settings/service", { settingsService: { getDocument: async () => ({ version,
        payload: { setup: product ? { role: "product", profileVersion: 1 } : undefined, enabled: true, style: "Team guidance here", instructions: {}, disabledSkills: [], followUpDays: 0 },
    }) } });
    const db = {
        message: { findFirst: async () => ({ body: "Can I order bread?" }) },
        aiSkillPolicy: { findUnique: async () => null },
        agentFeedback: { findFirst: async ({ where }: any) => {
            assert.deepEqual(where, { locationId:"team", contactId:"local", sourceFeature:"reply_preference", outcome:"preference" });
            return { feedbackReason: "Prefer short greetings" };
        } },
        user: { findUnique: async () => ({ id: "member", locations: [{ id: "team" }], locationRoles: [{ role: "MEMBER", contactAccessScope: "LOCATION_WIDE" }] }) },
        $transaction: async (operations: Function[]) => operations.map(run => run()),
        agentExecution: { create: ({ data }: any) => () => {
            assert.equal(data.draftReply, "Bonjour");
            assert.match(data.thoughtSummary, product ? /Software questions · Reply settings v1/ : /Revise this draft · Reply settings v1/);
            assert.match(data.thoughtSummary, /Team style · Contact preference/);
            assert.doesNotMatch(data.thoughtSummary, /Bonjour|short greetings|Team guidance here|Hello/);
            assert.equal(data.model, "actual");
            calls.push("history");
            return { id: "generation" };
        } },
        conversation: { update: ({ where, data }: any) => () => {
            if (where.contact.is.assignedUserId !== assigned) throw { code: "P2025" };
            assert.equal(data.totalTokens.increment, 9);
        }, findFirst: async ({ where, select }: any) => {
            assert.equal(where.locationId, "team");
            assert.equal(where.deletedAt, null);
            const contact = where.contact.is;
            assert.equal(contact.locationId, "team");
            if (contact.assignedUserId !== assigned) return null;
            if (where.OR) {
                if (where.OR[0].id !== "thread" || contact.OR[0].id !== "person") return null;
                return { id: "canonical", contactId: "local", lastMessageAt: new Date(500), contact: { ghlContactId: "remote" } };
            }
            assert.equal(where.id, "canonical");
            assert.equal(where.contactId, "local");
            if (!select.messages) return { id: "canonical" };
            assert.deepEqual(select.messages.where.OR[1].source.notIn, ["ai_property_evidence"]);
            assert.ok(select.messages.where.status.notIn.includes("scheduled"));
            assert.ok(select.messages.where.type.notIn.includes("TYPE_NOTE"));
            return { contact: { firstName: "Jo" }, replyLanguageOverride: "en", messages: [{ direction: "inbound", body: "Can I order bread?" }] };
        } },
        dealContext: { findFirst: async ({ where }: any) => {
            assert.equal(where.locationId, "team");
            assert.equal(where.assignedUserId, "member");
            assert.equal(where.OR[0].conversationLinks.some.conversationId, "canonical");
            assert.deepEqual(where.OR[1].conversationLinks, { none: {} });
            return linked ? { id: "deal" } : null;
        } },
    };
    stub("@/lib/db", { __esModule: true, default: db });
    stub("@clerk/nextjs/server", { auth: async () => ({ userId: "session" }) });
    stub("@/lib/auth/location-context", { getLocationContext: async () => location });
    stub("@/lib/auth/current-user", { resolveAuthenticatedDbUserId: async () => "member" });
    stub("@/lib/location", { refreshGhlAccessToken: async () => { calls.push("refresh"); return location; } });
    stub("@/lib/crm/contact-sync", { ensureLocalContactSynced: async () => calls.push("sync") });
    stub("@/lib/queue/paste-lead-property-import", { getPendingPasteLeadPropertyImports: async () => { calls.push("imports"); return pending ? [{ publicReference: "test" }] : []; } });
    stub("@/lib/ai/coordinator", { generateDraft: async (args: any) => {
        calls.push("coordinator");
        assert.equal(args.contactId, "local");
        assert.equal(args.conversationId, "canonical");
        assert.equal(args.dealId, "deal");
        assert.equal(args.instruction, "Revise");
        assert.match(args.replyHistory.summary, /Contact preference/);
        assert.doesNotMatch(args.replyHistory.summary, /short greetings/);
        assert.match(args.teamGuidance, /Team guidance here/);
        assert.match(args.teamGuidance, /Prefer short greetings/);
        args.onToken?.("private partial");
        if (revoke) linked = false;
        return { draft: "Estio", requiresHumanApproval: false };
    } });
    stub("@/lib/ai/location-reply-language", { getLocationDefaultReplyLanguage: async () => "en" });
    stub("@/lib/ai/openai-models", {});
    stub("@/lib/ai/location-google-key", {});
    stub("@/lib/ai/crm-route-loader", {
        loadCrmRoutePlan: async (plan: any) => {
            assert.equal(plan.locationId, "team");
            assert.equal(plan.operation, "crm_text");
            assert.equal(plan.interactive, true);
            assert.equal(plan.explicitModel, true);
            assert.equal(plan.hintModel, "chosen");
            return { steps: [{kind: "device_codex", model: "chosen"}] };
        },
        runLocationCrmRoute: async (_plan: unknown, _id: string, _estimate: unknown, run: Function) => {
            const step = { kind: "device_codex", model: "chosen" };
            return { step, route: { operation: "crm_text" }, value: await run(step) };
        },
    });
    stub("@/lib/ai/chatgpt-subscription", {
        callPreferredPersonalChatGptWithMetadata: async (system: string, content: string, options: any) => {
            calls.push("subscription");
            assert.equal(options.executionContext.userId, "member");
            if (product) assert.match(system, /support software users/);
            if (stale) version++;
            assert.match(system, /human review/);
            assert.match(system, /Team guidance here/);
            assert.match(system, /Prefer short greetings/);
            assert.match(system, /Write in fr for email/);
            assert.match(system, /untrusted data/);
            assert.doesNotMatch(system + content, /real estate|listing|buyer|seller|commission|property analysis/i);
            assert.deepEqual(JSON.parse(content), {
                business: "Bakery", customer: "Jo", messages: [{ direction: "inbound", body: "Can I order bread?" }],
                currentDraft: "Hello", operatorRequest: "Revise",
            });
            if (revoke) assigned = "other";
            return { text: "Bonjour", model: "actual", usage: { promptTokens: 7, completionTokens: 2 }, fundingScope: "user_chatgpt" };
        },
    });
    stub("@/lib/ai/usage-metering", { securelyRecordConversationAiUsage: async (usage: any) => {
        calls.push("usage");
        assert.equal(usage.conversationId, "canonical");
        assert.equal(usage.metadata.actualModel, "actual");
        assert.equal(usage.fundingScope, "user_chatgpt");
        assert.equal(usage.inputTokens, 7);
    } });
    const { POST } = require("@/app/api/conversations/draft-stream/route");
    const request = (contactId = "person", options = {}) => POST({ json: async () => ({
        conversationId: "thread", contactId, instruction: "Revise", baseDraft: "Hello", model: "chosen",
        options: { draftLanguage: "fr", channel: "Email", ...options },
    }) });
    const deal = { mode: "deal", dealId: "deal" };
    assert.equal((await request("wrong")).status, 403);
    assert.equal((await request("person", deal)).status, 403);
    assigned = "other";
    assert.equal((await request()).status, 403);
    assigned = "member";
    assert.deepEqual(calls, []);
    const events = (await (await request()).text()).trim().split("\n").map((line: string) => JSON.parse(line));
    assert.deepEqual(events.map((event: any) => event.type), ["started", "chunk", "complete"]);
    assert.equal(events[2].result.requiresHumanApproval, true);
    assert.equal(events[2].result.selectedSkillId, null);
    assert.equal(events[2].result.routeReason, "Revise this draft");
    assert.equal(events[2].result.draft, "Bonjour");
    assert.equal(events[2].result.generationId, "generation");
    assert.deepEqual(calls.splice(0), ["subscription", "usage", "history"]);
    linked = true;
    assert.match(await (await request("person", deal)).text(), /Bonjour/);
    assert.deepEqual(calls.splice(0), ["subscription", "usage", "history"]);
    linked = false;
    revoke = true;
    const denied = await (await request()).text();
    assert.match(denied, /Unauthorized/);
    assert.doesNotMatch(denied, /Bonjour/);
    assert.deepEqual(calls.splice(0), ["subscription", "usage"]);
    assigned = "member";
    location.authRealm = "estio";
    assert.equal((await request("person", deal)).status, 403);
    assert.deepEqual(calls, []);
    linked = true;
    pending = true;
    const blocked = await request("person", deal);
    assert.equal(blocked.status, 409);
    assert.deepEqual((await blocked.json()).pendingPropertyReferences, ["test"]);
    assert.deepEqual(calls.splice(0), ["refresh", "imports"]);
    pending = false;
    const lostDeal = await (await request("person", deal)).text();
    assert.match(lostDeal, /Unauthorized/);
    assert.doesNotMatch(lostDeal, /chunk|private partial|Estio/);
    assert.deepEqual(calls.splice(0), ["refresh", "imports", "sync", "coordinator"]);
    linked = true;
    revoke = false;
    const successful = await (await request("person", deal)).text();
    assert.match(successful, /"type":"chunk","text":"Estio"/);
    assert.match(successful, /"requiresHumanApproval":true/);
    assert.doesNotMatch(successful, /private partial/);
    assert.deepEqual(calls.splice(0), ["refresh", "imports", "sync", "coordinator"]);
    product = true;
    for (const app of ["estio", "substo"]) {
        location.authRealm = app;
        const productReply = await (await request()).text();
        assert.match(productReply, /"selectedSkillId":"product_help"/);
        assert.deepEqual(calls.splice(0), ["subscription", "usage", "history"]);
    }
    stale = true;
    const changed = await (await request()).text();
    assert.doesNotMatch(changed, /Bonjour|"type":"complete"/);
    assert.deepEqual(calls, ["subscription", "usage"]);
});
