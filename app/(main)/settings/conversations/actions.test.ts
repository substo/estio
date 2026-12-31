import assert from "node:assert/strict";
import test from "node:test";
import { defaultReplyRules } from "@/lib/conversations/reply-rules";
import { SettingsVersionConflictError } from "@/lib/settings/errors";
import { isSubstoSettingsPage } from "@/lib/auth/settings-route-policy";
import { isSubstoCrmAction } from "@/lib/auth/substo-crm-actions";
import { visibleSettingsSections } from "../_components/sections";

test("Conversations settings and their actions are available to admins in both apps", () => {
    assert.equal(isSubstoSettingsPage("/settings/conversations"), true);
    for (const action of ["saveReplyRules", "listReplyRuleHistory", "previewReplyRuleVersion", "restoreReplyRuleVersion",
        "listReplyPreviewConversations", "getReplyPreviewMessage", "listReplyProposals", "reviewReplyProposal", "testReplySample", "suggestReplyStyle"]) {
        assert.equal(isSubstoCrmAction("settings/conversations/actions.ts", action), true, action);
    }
    assert.equal(isSubstoCrmAction("settings/conversations/actions.ts", "runAiRuntimeNowAction"), false);
    for (const app of ["estio", "substo"] as const) {
        const visible = (admin: boolean, actor = false) => visibleSettingsSections(app, admin ? "ADMIN" : "MEMBER", false, actor)
            .some(row => row.href === "/settings/conversations");
        assert.ok(visible(true));
        assert.ok(!visible(false) && !visible(true, true));
    }
});

test("workspace admins can preview and restore rules without overwriting a newer version or exposing customer text", async t => {
    function stub(path: string, exports: object) {
        const key = require.resolve(path);
        const previous = require.cache[key];
        require.cache[key] = { exports, loaded: true } as NodeModule;
        t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
    }
    const active = { user: { id: "local" }, role: "ADMIN", location: { id: "team", authRealm: "substo" } };
    let app = "substo";
    let contactRole = "ADMIN";
    let actor = false;
    let version = 0;
    let stored: any;
    const date = new Date("2026-12-30T12:00:00Z");
    const auditRows = [
        { id: "other-workspace", scopeId: "other", afterJson: defaultReplyRules, createdAt: date },
        { id: "legacy-invalid", scopeId: "team", afterJson: { ...defaultReplyRules, instructions: { property_search: "Find" } }, createdAt: date },
    ];
    let conversationReads = 0;
    function checkAuditWhere(where: any) {
        assert.equal(where.scopeType, "LOCATION");
        assert.equal(where.scopeId, "team");
        assert.equal(where.domain, "location.replies");
        assert.equal(where.operation, "UPSERT");
    }
    function checkConversationWhere(where: any) {
        assert.deepEqual(where.AND, { locationId: "team" });
        assert.deepEqual(where.location, { is: { authRealm: app } });
        assert.deepEqual(where.contact, { is: { locationId: "team" } });
        assert.equal(where.deletedAt, null);
        conversationReads++;
    }
    stub("@/lib/db", { default: {
        settingsAuditLog: {
            findMany: async ({ where, select }: any) => {
                checkAuditWhere(where);
                assert.deepEqual(select, { id: true, createdAt: true });
                return auditRows.filter(row => row.scopeId === where.scopeId).map(({ id, createdAt }) => ({ id, createdAt }));
            },
            findFirst: async ({ where, select }: any) => {
                checkAuditWhere(where);
                assert.deepEqual(select, { afterJson: true });
                return auditRows.find(row => row.id === where.id && row.scopeId === where.scopeId) ?? null;
            },
        },
        conversation: {
            findMany: async ({ where, select }: any) => {
                checkConversationWhere(where);
                assert.equal(where.messages.some.direction, "inbound");
                assert.deepEqual(select, { id: true, lastMessageAt: true, contact: { select: { name: true } } });
                return [{ id: "allowed", lastMessageAt: date, contact: { name: "Fixture contact" } }];
            },
        },
        message: {
            findMany: async () => [],
            findFirst: async ({ where, orderBy, select }: any) => {
                checkConversationWhere(where.conversation.is);
                assert.equal(where.direction, "inbound");
                assert.deepEqual(where.body, { not: null, notIn: [""] });
                assert.ok(where.status.notIn.includes("scheduled") && where.status.notIn.includes("queued"));
                assert.ok(where.type.notIn.includes("NOTE"));
                assert.deepEqual(where.OR, [{ source: null }, { source: { notIn: ["ai_property_evidence"] } }]);
                assert.deepEqual(orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
                assert.deepEqual(select, { id: true, body: true });
                return where.conversation.is.id === "allowed"
                    ? { id: "latest", body: app === "estio" ? "Could I book a viewing?" : "Could we schedule a call?" } : null;
            },
        },
    }, __esModule: true });
    stub("@clerk/nextjs/server", { auth: async () => ({ actor }) });
    stub("next/cache", { revalidatePath: () => {} });
    stub("@/lib/auth/active-location", { resolveActiveLocation: async () => active });
    stub("@/lib/auth/crm-action-guard", { assertCrmActionAllowed: async () => {} });
    stub("../_components/context", { requireSettingsContext: async () => ({
        app, access: { role: "ADMIN", locationId: "team" },
    }) });
    stub("@/lib/contacts/active-location-access", {
        getActiveContactsAccess: async () => ({ internalUserId: "local", role: contactRole, locationId: "team" }),
        resolveContactScope: (_access: unknown, requestedScope: string) => requestedScope,
    });
    stub("@/lib/settings/service", { settingsService: {
        upsertDocument: async ({ payload, expectedVersion, actorUserId, scopeId, domain }: any) => {
            assert.equal(actorUserId, "local");
            if (version !== expectedVersion) throw new SettingsVersionConflictError(expectedVersion, version);
            stored = { scopeId, domain, payload, version: ++version };
            auditRows.unshift({ id: `audit-${version}`, scopeId, createdAt: date, afterJson: payload });
            return stored;
        },
        getDocument: async ({ scopeId, domain }: any) => stored?.scopeId === scopeId && stored?.domain === domain ? stored : null,
    } });
    let profileReads = 0;
    let profileOutput = JSON.stringify({style:"Use warm language.", example:"Which time suits you?"});
    let blankProfile = false;
    stub("@/lib/business-profile/service", { getBusinessDetails: async (target: string) => {
        assert.equal(target, "team");
        profileReads++;
        return { email:"private@example.invalid", phones:["private123"], audience:blankProfile ? null : "Local teams",
            voice:{ tone:blankProfile ? null : "Plain", preferredWords:[], avoidedWords:[] } };
    } });
    let runs = 0;
    let reports = 0;
    let withdraw = false;
    stub("@/lib/ai/llm", { routeUsageMetadata: () => ({}), callLLMWithMetadata: async (_: unknown, system: string, input: string, options: any) => {
        if (options.jsonMode) {
            assert.equal(options.operation, "crm_text");
            assert.equal(options.locationId, "team");
            assert.equal(options.store, false);
            const { profile, sample } = JSON.parse(input);
            assert.match(sample, app === "estio" ? /viewing/ : /call/);
            assert.match(system, /untrusted background/);
            assert.doesNotMatch(input, /private@example|private123/);
            if (!blankProfile) assert.deepEqual(profile, { audience:"Local teams", tone:"Plain", prefer:[], avoid:[] });
            if (withdraw) active.role = "MEMBER";
            return { text:profileOutput, model:"fixture", usage:{promptTokens:10,completionTokens:4} };
        }
        runs++;
        assert.match(system, /Ask about time zones/);
        assert.match(system, /Warm/);
        assert.deepEqual(JSON.parse(input), { sample: "Can we schedule a call?" });
        assert.equal(options.operation, "crm_text");
        assert.equal(options.locationId, "team");
        assert.equal(options.executionMode, "interactive");
        assert.equal(options.store, false);
        if (withdraw) active.role = "MEMBER";
        return { text: "Which time zone?", provider: "google_gemini", fundingScope: "location_gemini", model: "fixture", usage: { promptTokens: 10, completionTokens: 4 } };
    } });
    stub("@/lib/ai/usage-metering", { securelyRecordAiUsage: async (record: any) => {
        if (record.action === "reply_style_setup") {
            assert.equal(record.userId, "local");
            assert.doesNotMatch(JSON.stringify(record), /Local teams|Which time/);
            return;
        }
        reports++;
        assert.equal(record.userId, "local");
        assert.equal(record.action, "reply_skill_sample");
        assert.equal(record.metadata.skillId, "appointment");
        assert.doesNotMatch(JSON.stringify(record), /schedule a call|time zones/);
    } });
    const { suggestReplyStyle, testReplySample, saveReplyRules, listReplyRuleHistory, previewReplyRuleVersion, restoreReplyRuleVersion,
        listReplyPreviewConversations, getReplyPreviewMessage } = require("./actions") as typeof import("./actions");
    const { readReplyRules } = require("@/lib/conversations/reply-guidance");
    const rules = { ...defaultReplyRules, style: "Warm", instructions: { appointment: "Ask about time zones" } };
    const sample = "Can we schedule a call?";
    assert.equal((await testReplySample("other", rules, sample)).success, false);
    assert.equal((await testReplySample("team", rules, "Please stop contacting me. " + sample)).success, false);
    assert.equal((await testReplySample("team", { ...rules, disabledSkills: ["appointment"] }, sample)).success, false);
    assert.equal(runs, 0);
    assert.deepEqual(await testReplySample("team", rules, sample), { success: true, text: "Which time zone?", provider: "google_gemini", fundingScope: "location_gemini", model: "fixture" });
    withdraw = true;
    assert.equal((await testReplySample("team", rules, sample)).success, false);
    assert.equal(runs, 2);
    assert.equal(reports, 2);
    assert.equal(conversationReads, 0);
    assert.equal(version, 0);
    active.role = "ADMIN";
    assert.deepEqual(await saveReplyRules("team", 0, rules), { success: true, version: 1 });
    assert.equal((await readReplyRules("team")).payload.style, "Warm");
    assert.equal((await readReplyRules("other")).payload.style, "");
    const stale = await saveReplyRules("team", 0, defaultReplyRules);
    assert.ok(!stale.success);
    assert.match(stale.error, /reload/);
    for (const patch of [{ followUpDays: 31 }, { instructions: { property_search: "Find" } }, { enabled: "yes" }]) {
        assert.equal((await saveReplyRules("team", 1, { ...rules, ...patch } as typeof rules)).success, false);
    }
    assert.deepEqual(await listReplyRuleHistory("team"), { success: true, entries: [
        { id: "audit-1", savedAt: date.toISOString() }, { id: "legacy-invalid", savedAt: date.toISOString() },
    ] });
    assert.deepEqual(await previewReplyRuleVersion("team", "audit-1"), { success: true, rules });
    assert.deepEqual(await previewReplyRuleVersion("team", "defaults"), { success: true, rules: defaultReplyRules });
    for (const id of ["other-workspace", "legacy-invalid"]) {
        assert.equal((await previewReplyRuleVersion("team", id)).success, false);
        assert.equal((await restoreReplyRuleVersion("team", 1, id)).success, false);
    }
    const newerRules = { ...rules, style: "Use brief replies", followUpDays: 2 };
    assert.equal((await saveReplyRules("team", 1, newerRules)).success, true);
    assert.equal((await restoreReplyRuleVersion("team", 1, "audit-1")).success, false);
    assert.deepEqual((await readReplyRules("team")).payload, newerRules);
    assert.deepEqual(await restoreReplyRuleVersion("team", 2, "audit-1"), { success: true, version: 3, rules });
    assert.deepEqual((await readReplyRules("team")).payload, rules);
    const history = await listReplyRuleHistory("team");
    assert.ok(history.success);
    assert.deepEqual(history.entries.slice(0, 3).map(entry => entry.id), ["audit-3", "audit-2", "audit-1"]);

    assert.deepEqual(await listReplyPreviewConversations("team"), { success: true, conversations: [
        { id: "allowed", label: "Fixture contact", lastMessageAt: date.toISOString() },
    ] });
    assert.deepEqual(await getReplyPreviewMessage("team", "allowed"), { success: true, skillId: "appointment" });
    assert.equal((await getReplyPreviewMessage("team", "foreign-or-trashed")).success, false);
    app = "estio";
    active.location.authRealm = "estio";
    assert.deepEqual(await getReplyPreviewMessage("team", "allowed"), { success: true, skillId: "viewing_management" });
    app = "substo";
    assert.equal((await getReplyPreviewMessage("team", "allowed")).success, false);
    active.location.authRealm = "substo";
    assert.equal(conversationReads, 4);
    contactRole = "MEMBER";
    assert.equal((await getReplyPreviewMessage("team", "allowed")).success, false);
    contactRole = "ADMIN";

    actor = true;
    assert.equal((await saveReplyRules("team", 3, rules)).success, false);
    assert.equal((await listReplyRuleHistory("team")).success, false);
    assert.equal((await listReplyPreviewConversations("team")).success, false);
    actor = false;
    active.location.id = "other";
    assert.equal((await getReplyPreviewMessage("team", "allowed")).success, false);
    assert.equal((await restoreReplyRuleVersion("team", 3, "audit-1")).success, false);
    active.location.id = "team";
    active.role = "MEMBER";
    assert.equal((await previewReplyRuleVersion("team", "audit-1")).success, false);
    assert.equal((await restoreReplyRuleVersion("team", 3, "audit-1")).success, false);
    assert.equal(conversationReads, 4);
    assert.equal(version, 3);
    assert.equal((await suggestReplyStyle("team")).success, false);
    active.role = "ADMIN";
    actor = true;
    assert.equal((await suggestReplyStyle("team")).success, false);
    actor = false;
    assert.equal((await suggestReplyStyle("other")).success, false);
    assert.equal(profileReads, 0);
    withdraw = false;
    for (app of ["substo", "estio"]) {
        active.location.authRealm = app;
        const result = await suggestReplyStyle("team");
        assert.ok(result.success);
        assert.equal(result.style, "Use warm language.");
        assert.equal(result.usedProfile, true);
    }
    blankProfile = true;
    const fallback = await suggestReplyStyle("team");
    assert.ok(fallback.success && !fallback.usedProfile);
    withdraw = true;
    assert.equal((await suggestReplyStyle("team")).success, false);
    active.role = "ADMIN";
    withdraw = false;
    profileOutput = JSON.stringify({style:"Partial draft"});
    assert.equal((await suggestReplyStyle("team")).success, false);
    assert.equal(profileReads, 5);
    assert.equal(conversationReads, 4);
    assert.equal(version, 3);
});
