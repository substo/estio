import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { chooseReplySkill, replySkills, type ReplyRules } from "@/lib/conversations/reply-rules";
import tailwindConfig from "../../../../tailwind.config";

const directory = resolve("app/(main)/settings/conversations");
const origin = "https://reply-settings.fixture.invalid";
const initial: ReplyRules = { enabled: true, style: "", disabledSkills: [], instructions: {}, followUpDays: 0 };

type SaveCall = { locationId: string; version: number; rules: ReplyRules };
type SaveOutcome = { success: true; version: number } | { success: false; error: string } | "lost";
type FixtureWindow = Window & { saveCalls: SaveCall[]; finishSave: (result: SaveOutcome) => void };

const entry = `
import { createRoot } from "react-dom/client";
import { ReplySettings } from "./reply-settings";

const realm = new URLSearchParams(location.search).get("realm");
const locationId = realm + "-workspace";
const saved = JSON.parse(sessionStorage.getItem(locationId) ?? "null");
createRoot(document.getElementById("root")).render(<main className="form-scope mx-auto max-w-3xl p-4">
    <ReplySettings realm={realm} locationId={locationId}
        blockedSkills={location.search.includes("blocked") ? ["viewing_management"] : []} initial={saved?.rules ?? ${JSON.stringify(initial)}} version={saved?.version ?? 5} />
</main>);
`;

const actionFixture = `
window.saveCalls = [];
export async function saveReplyRules(locationId, version, rules) {
    window.saveCalls.push({ locationId, version, rules });
    return new Promise((resolve, reject) => {
        window.finishSave = result => {
            const saved = JSON.parse(sessionStorage.getItem(locationId) ?? "null");
            if ((saved?.version ?? 5) !== version) {
                return resolve({ success: false, error: "Settings changed. Reload to review the latest version." });
            }
            if (result === "lost" || result.success) {
                const nextVersion = result === "lost" ? version + 1 : result.version;
                sessionStorage.setItem(locationId, JSON.stringify({ rules, version: nextVersion }));
            }
            if (result === "lost") return reject(new Error("Fixture lost the response"));
            resolve(result);
        };
    });
}
`;

let browser: Browser;
let script: string;
let css: string;

before(async () => {
    const bundle = await build({
        stdin: { contents: entry, resolveDir: directory, loader: "tsx" },
        bundle: true, write: false, platform: "browser", format: "esm", jsx: "automatic",
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        plugins: [{ name: "isolate-reply-settings", setup(build) {
            build.onResolve({ filter: /^\.\/actions$/ }, () => ({ path: "actions", namespace: "fixture" }));
            build.onResolve({ filter: /^next\/(image|link)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
            build.onLoad({ filter: /^actions$/, namespace: "fixture" }, () => ({ contents: actionFixture }));
            build.onLoad({ filter: /^next\//, namespace: "fixture" }, () => ({ contents: "export default () => null;" }));
        } }],
    });
    script = bundle.outputFiles[0].text;
    const config = { ...tailwindConfig, content: [resolve(directory, "reply-settings.tsx"), { raw: entry, extension: "tsx" }] };
    const globals = await postcss([tailwindcss(config)]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
    css = [globals.css, await readFile("components/form/tokens.css", "utf8"), await readFile("components/form/form.css", "utf8")].join("\n");
    browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});

after(async () => { await browser?.close(); });

async function open(t: TestContext, realm: "estio" | "substo", width: number, blocked = false) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 500, serviceWorkers: "block" });
    const errors: string[] = [];
    t.after(async () => {
        await context.close();
        assert.deepEqual(errors, []);
    });
    await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
            if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body:
                '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
                '<link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>' });
            if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: script });
            if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
        }
        errors.push(`Unexpected request ${url.href}`);
        return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${origin}/?realm=${realm}${blocked ? "&blocked" : ""}`);
    await page.getByRole("heading", { name: "Reply settings", exact: true }).waitFor().catch(error => {
        assert.fail(errors.length ? errors.join("\n") : error.message);
    });
    return page;
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as FixtureWindow).saveCalls);
const settle = (page: Page, result: SaveOutcome) => page.evaluate(result => (window as unknown as FixtureWindow).finishSave(result), result);

for (const [realm, width] of [["substo", 320], ["estio", 1280]] as const) {
    test(`${realm} presents one skill editor and an offline, keyboard-accessible preview at ${width}px`, async t => {
        const page = await open(t, realm, width);
        const skills = replySkills(realm);
        const picker = page.getByLabel("Reply skill");
        const instructions = page.getByRole("textbox", { name: /Extra instructions for/ });
        await picker.waitFor();
        assert.deepEqual(await picker.locator("option").allTextContents(), skills.map(skill => skill.title));
        assert.equal(await instructions.count(), 1);
        await instructions.fill("Keep the first skill instructions.");
        assert.ok(skills[1]);
        await picker.selectOption(skills[1].id);
        assert.equal(await instructions.inputValue(), "");
        await picker.selectOption(skills[0].id);
        assert.equal(await instructions.inputValue(), "Keep the first skill instructions.");

        const style = page.getByRole("textbox", { name: "Writing style" });
        await style.fill("Use plain language. " + "W".repeat(330));
        const preview = page.getByText("Preview reply rules", { exact: true });
        await preview.focus();
        await page.keyboard.press("Enter");
        await page.keyboard.press("Tab");
        const previewContents = page.locator("details");
        const sample = page.getByRole("textbox", { name: "Sample customer message" });
        assert.equal(await sample.evaluate(element => element === document.activeElement), true);
        const sampleText = await sample.inputValue();
        const expected = chooseReplySkill(realm, initial, sampleText);
        assert.ok(expected, `Default ${realm} sample should demonstrate a skill`);
        await previewContents.getByText(expected.procedure, { exact: true }).waitFor();
        await previewContents.getByText(expected.example, { exact: true }).waitFor();
        await picker.selectOption(expected.id);
        await instructions.fill("Ask for one date only.");
        await previewContents.getByText("Ask for one date only.", { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);

        await sample.fill(`Please stop contacting me. ${sampleText}`);
        await previewContents.getByText("No reply skill applies to this message.", { exact: true }).waitFor();
        assert.equal(await previewContents.getByText(expected.example, { exact: true }).count(), 0);
        await previewContents.getByText(/^Use plain language\./).waitFor();
        await sample.fill(sampleText);

        await page.getByRole("checkbox", { name: "Use this skill" }).uncheck();
        assert.equal(await previewContents.getByText("Ask for one date only.", { exact: true }).count(), 0);
        await sample.focus();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Enter");
        await sample.waitFor({ state: "hidden" });
        assert.equal(await preview.evaluate(element => element === document.activeElement), true);
        await page.keyboard.press("Enter");
        await sample.fill("  ");
        await page.getByText("Enter a sample message to see which skill applies.", { exact: true }).waitFor();
        await page.getByRole("checkbox", { name: "Use reply rules for drafts" }).uncheck();
        await page.getByText("Reply rules are off.", { exact: true }).waitFor();
        assert.equal(await page.getByRole("link", { name: "AI order in Settings" }).getAttribute("href"), "/settings/ai?from=crm");
        assert.deepEqual(await calls(page), []);
    });
}

test("save blocks duplicate submissions and preserves edits when a saved response is lost", async t => {
    const page = await open(t, "substo", 390);
    const style = page.getByRole("textbox", { name: "Writing style" });
    const days = page.getByRole("spinbutton", { name: "Follow-up reminder (days)" });
    const save = page.getByRole("button", { name: "Save reply settings" });
    await style.fill("Use clear dates.");
    await days.fill("31");
    await save.press("Enter");
    assert.deepEqual(await calls(page), []);
    await days.fill("30");
    await save.press("Enter");
    await page.getByRole("button", { name: "Saving…" }).press("Enter");
    assert.deepEqual(await calls(page), [{ locationId: "substo-workspace", version: 5, rules: { ...initial, style: "Use clear dates.", followUpDays: 30 } }]);
    await settle(page, { success: true, version: 6 });
    const saved = page.getByRole("status").filter({ hasText: "Reply settings saved." });
    await saved.waitFor();

    await days.fill("0");
    await save.press("Enter");
    assert.equal((await calls(page)).at(-1)?.version, 6);
    assert.equal((await calls(page)).at(-1)?.rules.followUpDays, 0);
    await settle(page, "lost");
    await page.getByRole("alert").filter({ hasText: "Could not confirm the save. Your edits are still here." }).waitFor();
    assert.equal(await saved.count(), 0);
    assert.equal(await style.inputValue(), "Use clear dates.");
    assert.equal(await days.inputValue(), "0");
    assert.equal(await save.evaluate(element => element === document.activeElement), true);

    await save.press("Enter");
    await settle(page, { success: true, version: 8 });
    await page.getByRole("alert").filter({ hasText: "Settings changed. Reload to review the latest version." }).waitFor();
    assert.equal(await style.inputValue(), "Use clear dates.");

    await page.reload();
    assert.equal(await style.inputValue(), "Use clear dates.");
    assert.equal(await days.inputValue(), "0");
});

test("an Estio policy blocks the skill in the offline preview without rewriting team settings", async t => {
    const page = await open(t, "estio", 390, true);
    await page.getByText("Preview reply rules", { exact: true }).click();
    await page.getByText("An advanced policy disables this skill.", { exact: true }).waitFor();
    assert.equal(await page.getByText("Example reply", { exact: true }).count(), 0);
    assert.deepEqual(await calls(page), []);
});
