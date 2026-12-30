import assert from "node:assert/strict";
import test from "node:test";
import { defaultReplyRules } from "@/lib/conversations/reply-rules";
import { SettingsVersionConflictError } from "@/lib/settings/errors";
import { isSubstoSettingsPage } from "@/lib/auth/settings-route-policy";
import { isSubstoCrmAction } from "@/lib/auth/substo-crm-actions";
import { visibleSettingsSections } from "../_components/sections";

test("Conversations is an admin setting in both apps with a single Substo write", () => {
    assert.equal(isSubstoSettingsPage("/settings/conversations"), true);
    assert.equal(isSubstoCrmAction("settings/conversations/actions.ts", "saveReplyRules"), true);
    assert.equal(isSubstoCrmAction("settings/conversations/actions.ts", "runAiRuntimeNowAction"), false);
    for (const app of ["estio", "substo"] as const) {
        const visible = (admin: boolean, actor = false) => visibleSettingsSections(app, admin ? "ADMIN" : "MEMBER", false, actor)
            .some(row => row.href === "/settings/conversations");
        assert.ok(visible(true));
        assert.ok(!visible(false) && !visible(true, true));
    }
});

test("saved settings reach the next reader and reject stale edits, cross-app skills and a changed workspace", async t => {
    function stub(path: string, exports: object) {
        const key = require.resolve(path);
        const previous = require.cache[key];
        require.cache[key] = { exports, loaded: true } as NodeModule;
        t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
    }
    const active = { user: { id: "local" }, role: "ADMIN", location: { id: "team", authRealm: "substo" } };
    let actor = false;
    let version = 0;
    let stored: any;
    stub("@clerk/nextjs/server", { auth: async () => ({ actor }) });
    stub("next/cache", { revalidatePath: () => {} });
    stub("@/lib/auth/active-location", { resolveActiveLocation: async () => active });
    stub("@/lib/auth/crm-action-guard", { assertCrmActionAllowed: async () => {} });
    stub("../_components/context", { requireSettingsContext: async () => ({
        app: "substo", access: { role: "ADMIN", locationId: "team" },
    }) });
    stub("@/lib/settings/service", { settingsService: {
        upsertDocument: async ({ payload, expectedVersion, actorUserId, scopeId, domain }: any) => {
            assert.equal(actorUserId, "local");
            if (version !== expectedVersion) throw new SettingsVersionConflictError(expectedVersion, version);
            stored = { scopeId, domain, payload, version: ++version };
            return stored;
        },
        getDocument: async ({ scopeId, domain }: any) => stored?.scopeId === scopeId && stored?.domain === domain ? stored : null,
    } });
    const { saveReplyRules } = require("./actions");
    const { readReplyRules } = require("@/lib/conversations/reply-guidance");
    const rules = { ...defaultReplyRules, style: "Warm", instructions: { appointment: "Ask about time zones" } };
    assert.deepEqual(await saveReplyRules("team", 0, rules), { success: true, version: 1 });
    assert.equal((await readReplyRules("team")).payload.style, "Warm");
    assert.equal((await readReplyRules("other")).payload.style, "");
    assert.match((await saveReplyRules("team", 0, defaultReplyRules)).error, /reload/);
    for (const patch of [{ followUpDays: 31 }, { instructions: { property_search: "Find" } }, { enabled: "yes" }]) {
        assert.equal((await saveReplyRules("team", 1, { ...rules, ...patch })).success, false);
    }
    actor = true;
    assert.equal((await saveReplyRules("team", 1, rules)).success, false);
    actor = false;
    active.location.id = "other";
    assert.equal((await saveReplyRules("team", 1, rules)).success, false);
    active.location.id = "team";
    active.role = "MEMBER";
    assert.equal((await saveReplyRules("team", 1, rules)).success, false);
    assert.equal(version, 1);
});
