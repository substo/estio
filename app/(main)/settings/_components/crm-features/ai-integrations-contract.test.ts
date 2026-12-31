import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import { connectionItems } from "../sections";

const root = process.cwd();

test("shared hosts use one AI provider editor, custom domains retain their own key forms", async () => {
    const paths = (tenant: boolean) => connectionItems("estio", "ADMIN", tenant, false).map(item => item.href);
    assert.ok(paths(false).includes("/settings/ai/connections"));
    assert.ok(paths(true).includes("/settings/ai/connections"));
    assert.ok(paths(false).includes("/settings/connections/chatgpt-subscription"));
    assert.ok(!connectionItems("estio", "MEMBER", true, false).some(item => item.href === "/settings/ai/connections"));
    assert.ok(!connectionItems("estio", "ADMIN", true, true).some(item => item.href === "/settings/ai/connections"));
    const tenant = await readFile(`${root}/app/(main)/settings/ai/connections/tenant-provider-keys.tsx`, "utf8");
    assert.match(tenant, /resolveIntegrationAdminContext/);
    assert.match(tenant, /id="google"/);
    assert.match(tenant, /id="openai"/);
    const page = await readFile(`${root}/app/(main)/settings/ai/connections/page.tsx`, "utf8");
    assert.doesNotMatch(page, /redirect\(/);
    assert.ok(page.indexOf("if (tenantHost)") >= 0 && page.indexOf("if (tenantHost)") < page.indexOf("await getConnections("));
});

test("device-code UX exposes accessible states without terminal instructions", async () => {
    const [panel, page] = await Promise.all([
        readFile(`${root}/app/(main)/settings/connections/chatgpt-subscription/chatgpt-connection-panel.tsx`, "utf8"),
        readFile(`${root}/app/(main)/settings/connections/chatgpt-subscription/page.tsx`, "utf8"),
    ]);
    assert.match(panel, /DialogTitle/);
    assert.match(panel, /DialogDescription/);
    assert.match(panel, /aria-live="polite"/);
    assert.match(panel, /waiting/);
    assert.match(panel, /connected/);
    assert.match(panel, /min-h-11/);
    assert.match(page, /One encrypted server-side ChatGPT connection/);
    assert.match(page, /Only used by you/);
    assert.match(page, /Use an account dedicated to this Location/);
    assert.match(panel, /scope === "LOCATION" \? "Location" : "personal"/);
    assert.doesNotMatch(`${panel}\n${page}`, /codex login|terminal command/i);
});

test("location browser sign-in is accepted only through the admin-scoped device route", async () => {
    const route = await readFile(`${root}/app/api/admin/settings/integrations/chatgpt-subscription/device/route.ts`, "utf8");
    assert.match(route, /operation === "start"[\s\S]*startCodexDeviceAuth/);
    assert.match(route, /verifyUserIsLocationAdmin/);
    assert.doesNotMatch(route, /save_personal|browser sign-in is personal/);
});

test("Gemini saves only the encrypted settings secret and does not duplicate new keys", async () => {
    const actions = await readFile(`${root}/app/(main)/settings/connections/ai-provider-actions.ts`, "utf8");
    assert.match(actions, /settingsService\.setSecret/);
    assert.doesNotMatch(actions, /siteConfig\.upsert/);
});

test("custom domains read key status only for an admin in the selected Location acting as themselves", async () => {
    const { default: ts } = await import("typescript");
    const { runInNewContext } = await import("node:vm");
    const source = await readFile(`${root}/app/(main)/settings/ai/connections/tenant-provider-keys.tsx`, "utf8");
    const code = ts.transpileModule(source, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020,
    } }).outputText;
    for (const role of ["member", "other-location", "impersonating", "admin"]) {
        const reads: string[] = [];
        const fixture: Record<string, unknown> = {
            "react/jsx-runtime": await import("react/jsx-runtime"),
            "@clerk/nextjs/server": { auth: async () => ({ actor: role === "impersonating" ? {} : null }) },
            "next/navigation": { notFound: () => { throw new Error("not found"); } },
            "../../connections/admin-context": { resolveIntegrationAdminContext: async () => {
                if (role === "member") throw new Error("not an admin");
                return { locationId: role === "other-location" ? "other" : "active" };
            } },
            "@/lib/settings/constants": await import("@/lib/settings/constants"),
            "@/lib/settings/service": { settingsService: { hasSecret: async ({scopeId}: {scopeId: string}) => {
                reads.push(scopeId);
                return false;
            } } },
            "@/components/form/button": { FormButtonLink: "a" },
            "../../_components/settings-ui": { SettingsPage: "main", SettingsCard: "section" },
            "../../connections/location-ai-key-form": { LocationAiKeyForm: "form" },
            "../../connections/ai-provider-actions": {},
        };
        const module = { exports: {} as typeof import("../../ai/connections/tenant-provider-keys") };
        runInNewContext(code, { exports: module.exports, require: (name: string) => fixture[name] });
        const result = module.exports.TenantProviderKeys({ locationId: "active" });
        if (role === "admin") {
            const page = await result;
            assert.equal(page.type, "main");
            assert.deepEqual(reads, ["active", "active"]);
        } else {
            await assert.rejects(result, /not found/);
            assert.deepEqual(reads, []);
        }
    }
});
