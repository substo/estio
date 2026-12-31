import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import { connectionItems } from "../sections";

const root = process.cwd();

test("shared hosts use one AI provider editor, custom domains retain their own key forms", async () => {
    const paths = (tenant: boolean) => connectionItems("estio", "ADMIN", tenant, false).map(item => item.href);
    assert.ok(paths(false).includes("/settings/ai/connections"));
    assert.ok(!paths(true).includes("/settings/ai/connections"));
    assert.ok(paths(false).includes("/settings/integrations/chatgpt-subscription"));
    for (const [route, anchor] of [["gemini", "google"], ["openai-api", "openai"]]) {
        assert.ok(!paths(false).includes(`/settings/integrations/${route}`));
        assert.ok(paths(true).includes(`/settings/integrations/${route}`));
        const source = await readFile(`${root}/app/(main)/settings/integrations/${route}/page.tsx`, "utf8");
        assert.ok(source.includes(`#${anchor}`));
        assert.match(source, /tenantHost/);
    }
});

test("device-code UX exposes accessible states without terminal instructions", async () => {
    const [panel, page] = await Promise.all([
        readFile(`${root}/app/(main)/settings/integrations/chatgpt-subscription/chatgpt-connection-panel.tsx`, "utf8"),
        readFile(`${root}/app/(main)/settings/integrations/chatgpt-subscription/page.tsx`, "utf8"),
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
    const actions = await readFile(`${root}/app/(main)/settings/integrations/ai-provider-actions.ts`, "utf8");
    assert.match(actions, /settingsService\.setSecret/);
    assert.doesNotMatch(actions, /siteConfig\.upsert/);
});
