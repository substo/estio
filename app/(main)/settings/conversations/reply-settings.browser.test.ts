import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { chooseReplySkill, replyStarter, replySkills, type ReplyRules } from "@/lib/conversations/reply-rules";
import tailwindConfig from "../../../../tailwind.config";

const directory = resolve("app/(main)/settings/conversations");
const origin = "https://reply-settings.fixture.invalid";
const initial: ReplyRules = { enabled: true, style: "", disabledSkills: [], instructions: {}, followUpDays: 0 };

type SaveCall = { locationId: string; version: number; rules: ReplyRules };
type SaveOutcome = { success: true; version: number } | { success: false; error: string } | "lost";
type FixtureWindow = Window & {
    saveCalls: SaveCall[];
    finishSave: (result: SaveOutcome) => void;
    practiceCalls?: number;
    setupCalls?: number;
    refresh: () => void;
    account: string;
    restoreCalls: Array<{ locationId: string; version: number; historyId: string }>;
    finishCheck: (id: string, skillId: string | null) => void;
};

const entry = `
import { createRoot } from "react-dom/client";
import { ReplySettings } from "./reply-settings";

const realm = new URLSearchParams(location.search).get("realm");
const locationId = realm + "-workspace";
const verify = {state: "verify", label: "Personal login", reason: "Your personal login needs a check."};
const root = createRoot(document.getElementById("root"));
const offline = {state: "unavailable", label: "Unavailable", reason: "Connect a text model in AI settings."};
const ready = {state: "ready", label: "Fixture model", reason: "Connected"};
window.refresh = () => {
const saved = JSON.parse(sessionStorage.getItem(locationId) ?? "null");
root.render(<main className="form-scope mx-auto max-w-3xl p-4">
    <ReplySettings realm={realm} locationId={locationId} accountId={window.account ?? "admin"}
        setupProfile={location.search.includes("profile") ? {name:location.search.includes("long") ? "Q".repeat(150) : "Fixture", summary:"We make videos.", audience:location.search.includes("broad") ? "Families ".repeat(80) : "Local brands", tone:"Friendly", style:"Keep it simple.", version:4} : undefined}
        readiness={location.search.includes("offline") ? offline : location.search.includes("unknown") ? undefined : location.search.includes("verify") ? verify : ready}
        inboxReadiness={offline}
        blockedSkills={location.search.includes("blocked") ? ["viewing_management"] : []} initial={saved?.rules ?? ${JSON.stringify(initial)}} version={saved?.version ?? 5} />
</main>);
};
window.refresh();
`;

const actionFixture = `
export async function suggestReplyStyle(locationId) {
    window.setupCalls = (window.setupCalls ?? 0) + 1;
    if (location.search.includes("failure")) throw new Error("Offline");
    return { success: true, model: "fixture", style: "Keep one next step.", sample: "Can we meet?", example: "What day works for you?", usedProfile: true };
}
export async function testReplySample() {
    window.practiceCalls = (window.practiceCalls ?? 0) + 1;
    return { success: true, model: "fixture", provider: "Fixture provider", fundingScope: "workspace", text: "Which time zone?" };
}
window.saveCalls = [];
window.restoreCalls = [];
const savedRules = { ...${JSON.stringify(initial)}, style: "Use the saved style.", followUpDays: 7 };
const checks = new Map();
window.finishCheck = (id, skillId) => checks.get(id)({ success: true, skillId });
export async function listReplyPreviewConversations(locationId) {
    if (location.search.includes("empty")) return { success: true, conversations: [] };
    return { success: true, conversations: [
        { id: "first", label: "First fixture", lastMessageAt: "2026-12-30T12:15:00Z" },
        { id: "second", label: "Second fixture", lastMessageAt: "2026-12-30T09:00:00Z" },
    ] };
}
export async function getReplyPreviewMessage(locationId, id) {
    return new Promise(resolve => checks.set(id, resolve));
}
let reviewed = false;
export async function listReplyProposals() {
    return { success: true, approved: Number(reviewed), dismissed: 0, pending: reviewed ? [] : [{id:"p",feedbackReason:"Use local times."}] };
}
export async function reviewReplyProposal(locationId, id, version, decision) {
    if (id !== "p" || version !== 5 || decision !== "approve") throw Error("Unexpected approval");
    reviewed = true;
    return { success: true, result: { style: "Use local times.", version: 6 } };
}
export async function listReplyRuleHistory(locationId) {
    const saved = JSON.parse(sessionStorage.getItem(locationId) ?? "null");
    const entries = [{ id: "saved", savedAt: "2026-12-30T12:00:00Z" }];
    if (saved?.version > 5) entries.unshift({ id: "restored", savedAt: "2026-12-30T12:15:00Z" });
    return { success: true, entries: location.search.includes("empty") ? [] : entries };
}
export async function previewReplyRuleVersion(locationId, historyId) {
    return { success: true, rules: historyId === "defaults" ? ${JSON.stringify(initial)} : savedRules };
}
export async function restoreReplyRuleVersion(locationId, version, historyId) {
    window.restoreCalls.push({ locationId, version, historyId });
    const saved = JSON.parse(sessionStorage.getItem(locationId) ?? "null");
    if ((saved?.version ?? 5) !== version) return { success: false, error: "Settings changed. Reload to review the latest version." };
    const { rules } = await previewReplyRuleVersion(locationId, historyId);
    sessionStorage.setItem(locationId, JSON.stringify({ rules, version: version + 1 }));
    return { success: true, rules, version: version + 1 };
}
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
            build.onResolve({ filter: /^\.\/device-actions$/ }, () => ({ path: "device", namespace: "fixture" }));
            build.onLoad({ filter: /^device$/, namespace: "fixture" }, () => ({ contents: "export async function getReplyDeviceOffer(){return null} export async function startReplyDeviceRequest(){throw Error('unexpected')} export async function readReplyDeviceRequest(){throw Error('unexpected')}" }));
            build.onResolve({ filter: /^\.\/actions$/ }, () => ({ path: "actions", namespace: "fixture" }));
            build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "fixture" }));
            build.onLoad({ filter: /^navigation$/, namespace: "fixture" }, () => ({ contents: "const router = {refresh: () => window.refresh()}; export function useRouter(){return router}" }));
            build.onResolve({ filter: /^next\/(image|link)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
            build.onLoad({ filter: /^actions$/, namespace: "fixture" }, () => ({ contents: actionFixture }));
            build.onLoad({ filter: /^next\//, namespace: "fixture" }, () => ({ contents: "export default () => null;" }));
        } }],
    });
    script = bundle.outputFiles[0].text;
    const config = { ...tailwindConfig, content: [resolve(directory, "*.tsx"), resolve("components/ui/alert-dialog.tsx"), { raw: entry, extension: "tsx" }] };
    const globals = await postcss([tailwindcss(config)]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
    css = [globals.css, await readFile("components/form/tokens.css", "utf8"), await readFile("components/form/form.css", "utf8")].join("\n");
    browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});

after(async () => { await browser?.close(); });

async function open(t: TestContext, realm: "estio" | "substo", width: number, flags = "") {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 500, serviceWorkers: "block" });
    const errors: string[] = [];
    t.after(async () => {
        await context.close();
        assert.deepEqual(errors, []);
    });
    await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
            if (["/settings/ai", "/studio/onboarding", "/admin/onboarding"].includes(url.pathname)) {
                return route.fulfill({ contentType: "text/html", body: "<title>Fixture settings</title>" });
            }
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
    await page.goto(`${origin}/?realm=${realm}${flags ? `&${flags}` : ""}`);
    await page.getByRole("heading", { name: "Reply settings", exact: true }).waitFor().catch(error => {
        assert.fail(errors.length ? errors.join("\n") : error.message);
    });
    if (!flags.includes("simple")) {
        await page.getByText("Customize style, skills and follow-ups").click();
        await page.getByText("Team suggestions and version history").click();
    }
    return page;
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as FixtureWindow).saveCalls);
const settle = (page: Page, result: SaveOutcome) => page.evaluate(result => (window as unknown as FixtureWindow).finishSave(result), result);

for (const [realm, width] of [["substo", 320], ["estio", 1280]] as const) {
    test(`${realm} presents one skill editor and an offline, keyboard-accessible preview at ${width}px`, async t => {
        const page = await open(t, realm, width);
        const skills = replySkills(realm).filter(skill => skill.id !== "product_help");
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
        const preview = page.getByText("Try an enquiry", { exact: true });
        await preview.focus();
        await page.keyboard.press("Enter");
        await page.keyboard.press("Tab");
        const previewContents = preview.locator("..");
        const sample = page.getByRole("textbox", { name: "Sample customer message" });
        assert.equal(await sample.evaluate(element => element === document.activeElement), true);
        const sampleText = await sample.inputValue();
        const expected = chooseReplySkill(realm, initial, sampleText);
        assert.ok(expected, `Default ${realm} sample should demonstrate a skill`);
        await previewContents.getByText(expected.procedure, { exact: true }).waitFor();
        const example = replyStarter(realm, initial, sampleText).reply;
        assert.ok(example);
        await previewContents.getByText(example, { exact: true }).waitFor();
        await picker.selectOption(expected.id);
        await instructions.fill("Ask for one date only.");
        await previewContents.getByText("Ask for one date only.", { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);

        await sample.fill(`Please stop contacting me. ${sampleText}`);
        await previewContents.getByText("Stop request. Review contact preferences before replying.", { exact: true }).waitFor();
        assert.equal(await previewContents.getByText(example, { exact: true }).count(), 0);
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
        assert.equal(await page.getByRole("link", { name: /AI settings/ }).getAttribute("href"), "/settings/ai?from=crm");
        assert.deepEqual(await calls(page), []);
    });
}

test("save blocks duplicate submissions and preserves edits when a saved response is lost", async t => {
    const page = await open(t, "substo", 390);
    const style = page.getByRole("textbox", { name: "Writing style" });
    const days = page.getByRole("spinbutton", { name: "Follow-up reminder (days)" });
    const save = page.getByRole("button", { name: "Save for team" });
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
    await page.getByRole("status").filter({ hasText: "Checked the saved version." }).waitFor();
    assert.equal(await saved.count(), 0);
    assert.equal(await style.inputValue(), "Use clear dates.");
    assert.equal(await days.inputValue(), "0");
    assert.equal((await calls(page)).length, 2);
    assert.equal(await save.count(), 0);

    await page.reload();
    await page.getByText("Customize style, skills and follow-ups").click();
    assert.equal(await style.inputValue(), "Use clear dates.");
    assert.equal(await days.inputValue(), "0");
});

test("an Estio policy blocks the skill in the offline preview without rewriting team settings", async t => {
    const page = await open(t, "estio", 390, "blocked");
    await page.getByText("Try an enquiry", { exact: true }).click();
    await page.getByText("An advanced policy disables this skill.", { exact: true }).waitFor();
    assert.equal(await page.getByText("Example only", { exact: true }).count(), 0);
    assert.deepEqual(await calls(page), []);
});


test("conversation preview uses unsaved rules and ignores a response for a previous selection", async t => {
    const page = await open(t, "substo", 390);
    await page.getByText("Try an enquiry", { exact: true }).click();
    await page.getByRole("button", { name: "Use a recent conversation" }).click();
    const picker = page.getByLabel("Recent conversation");
    await picker.locator('option[value="first"]').waitFor({ state: "attached" });
    await page.keyboard.press("Tab");
    assert.equal(await picker.evaluate(element => element === document.activeElement), true);
    const skill = replySkills("substo")[0];
    await page.getByLabel("Reply skill").selectOption(skill.id);
    await page.getByRole("textbox", { name: /Extra instructions for/ }).fill("Only offer one time.");
    await picker.selectOption("first");
    await page.getByText("Checking the latest incoming text…").waitFor();
    await picker.selectOption("second");
    const finish = (id: string, skillId: string | null) => page.evaluate(({ id, skillId }) => {
        (window as unknown as FixtureWindow).finishCheck(id, skillId);
    }, { id, skillId });
    await finish("second", skill.id);
    await page.getByRole("definition").filter({ hasText: /^Only offer one time\.$/ }).waitFor();
    await finish("first", null);
    await page.getByRole("definition").filter({ hasText: /^Only offer one time\.$/ }).waitFor();
    await page.getByRole("checkbox", { name: "Use this skill" }).uncheck();
    await page.getByText("This skill is off.").waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Sample customer message" }).count(), 0);
    assert.deepEqual(await calls(page), []);
});

test("history previews without replacing edits, restores after confirmation and preserves newer saves", async t => {
    const page = await open(t, "estio", 390);
    const style = page.getByRole("textbox", { name: "Writing style" });
    await style.fill("Unsaved style");
    const history = page.getByText("Reply rule history", { exact: true });
    await history.focus();
    await page.keyboard.press("Enter");
    await page.getByLabel("Version to preview").selectOption("saved");
    await page.getByText("Use the saved style.", { exact: true }).waitFor();
    assert.equal(await style.inputValue(), "Unsaved style");
    const restore = page.getByRole("button", { name: "Restore this version" });
    await restore.click();
    const dialog = page.getByRole("alertdialog");
    assert.equal(await dialog.getByRole("button", { name: "Cancel" }).evaluate(element => element === document.activeElement), true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await restore.evaluate(element => element === document.activeElement), true);
    assert.deepEqual(await page.evaluate(() => (window as unknown as FixtureWindow).restoreCalls), []);

    await page.evaluate(rules => sessionStorage.setItem("estio-workspace", JSON.stringify({ rules, version: 6 })), {
        ...initial, style: "Newer style",
    });
    await restore.click();
    await dialog.getByRole("button", { name: "Restore reply rules" }).click();
    await dialog.getByRole("alert").filter({ hasText: "Settings changed." }).waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await style.inputValue(), "Unsaved style");

    await page.reload();
    await page.getByText("Customize style, skills and follow-ups").click();
    assert.equal(await style.inputValue(), "Newer style");
    await page.getByText("Team suggestions and version history").click();
    await history.click();
    await page.getByLabel("Version to preview").selectOption("saved");
    await restore.click();
    await dialog.getByRole("button", { name: "Restore reply rules" }).click();
    await page.getByRole("status").filter({ hasText: "Reply rules restored as a new version." }).waitFor();
    assert.equal(await style.inputValue(), "Use the saved style.");
    assert.equal(await page.getByRole("spinbutton", { name: "Follow-up reminder (days)" }).inputValue(), "7");
    assert.deepEqual(await page.evaluate(() => (window as unknown as FixtureWindow).restoreCalls), [
        { locationId: "estio-workspace", version: 6, historyId: "saved" },
    ]);
    await page.reload();
    await page.getByText("Customize style, skills and follow-ups").click();
    assert.equal(await style.inputValue(), "Use the saved style.");
});

test("empty conversations and history stay usable on mobile", async t => {
    const page = await open(t, "substo", 320, "empty");
    await page.getByText("Try an enquiry", { exact: true }).click();
    await page.getByRole("button", { name: "Use a recent conversation" }).click();
    await page.getByText("No recent conversations have incoming text.").waitFor();
    await page.getByRole("button", { name: "Use a sample message" }).click();
    await page.getByRole("textbox", { name: "Sample customer message" }).waitFor();
    await page.getByText("Reply rule history", { exact: true }).click();
    await page.getByText("No reply rules have been saved yet.").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
});

test("review protects unsaved style, then applies the explicit team rule", async t => {
    const page = await open(t, "substo", 390);
    const style = page.getByLabel("Writing style");
    await style.fill("Unsaved work");
    await page.getByText("Team rule suggestions", { exact: true }).click();
    const approve = page.getByRole("button", { name: "Approve and add to style" });
    await approve.click();
    await page.getByText("Save your writing style before approving a rule.").waitFor();
    assert.equal(await style.inputValue(), "Unsaved work");
    await style.fill("");
    await approve.click();
    await page.getByText("1 approved · 0 dismissed").waitFor();
    assert.equal(await style.inputValue(), "Use local times.");
    assert.equal(await approve.count(), 0);
});

test("the optional AI rehearsal only runs on a sample and expires after an edit", async t => {
    const page = await open(t, "estio", 390);
    await page.getByText("Try an enquiry", { exact: true }).click();
    const run = page.getByRole("button", { name: "Test with AI" });
    await run.waitFor();
    assert.equal(await page.getByText("Which time zone?").count(), 0);
    await run.click();
    await page.getByText("Which time zone?").waitFor();
    await page.getByLabel("Writing style").fill("Warm");
    assert.equal(await page.getByText("Which time zone?").count(), 0);
    await page.getByRole("button", { name: "Use a recent conversation" }).click();
    assert.equal(await run.count(), 0);
    assert.deepEqual(await calls(page), []);
});

for (const realm of ["estio", "substo"] as const) {
    test(realm + " previews each skill with its own example and preserves typed samples", async t => {
        const page = await open(t, realm, 390);
        const picker = page.getByLabel("Reply skill");
        const sample = page.getByRole("textbox", { name: "Sample customer message" });
        await page.getByText("Try an enquiry", { exact: true }).click();
        const skills = replySkills(realm).filter(skill => skill.id !== "product_help");
        for (const skill of skills) {
            await picker.selectOption(skill.id);
            assert.equal(chooseReplySkill(realm, initial, await sample.inputValue())?.id, skill.id);
            const example = replyStarter(realm, initial, skill.sample).reply;
            assert.ok(example);
            assert.ok(await page.getByText(example, { exact: true }).isVisible());
        }
        await sample.fill(skills[0].sample);
        await page.getByText(/This message matches a different skill/).waitFor();
        await picker.selectOption(skills[0].id);
        await page.getByRole("checkbox", { name: "Use this skill" }).uncheck();
        await picker.selectOption("cancellation");
        await page.getByText(/is off. Choose it in Reply skill/).waitFor();
        assert.equal(await page.getByRole("button", { name: "Test with AI" }).count(), 0);
        const custom = "Can we change the booking to Thursday?";
        await sample.fill(custom);
        await picker.selectOption(skills[0].id);
        assert.notEqual(await sample.inputValue(), custom);
        await picker.selectOption("cancellation");
        assert.equal(await sample.inputValue(), custom);
        await page.getByRole("button", { name: "Reset sample" }).click();
        assert.notEqual(await sample.inputValue(), custom);
        assert.equal(chooseReplySkill(realm, initial, await sample.inputValue())?.id, "cancellation");
        assert.deepEqual(await calls(page), []);
    });
}

for (const realm of ["estio", "substo"] as const) {
    test(realm + " offers one-click setup, a reviewed sample and explicit save without manual fields", async t => {
        const page = await open(t, realm, realm === "estio" ? 880 : 375, "simple");
        await page.getByText("Optional AI writing style").press("Enter");
        const setup = page.getByRole("button", { name: "Set up with AI" });
        await setup.waitFor();
        assert.equal(await page.locator("select:visible, textarea:visible, input:visible").count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(await page.evaluate(() => (window as any).setupCalls || 0), 0);
        await setup.press("Enter");
        await page.getByText("What day works for you?").waitFor();
        assert.equal(await page.evaluate(() => (window as any).setupCalls), 1);
        assert.equal(await calls(page).then(rows => rows.length), 0);
        await page.getByRole("button", { name: "Save for team" }).click();
        assert.deepEqual((await calls(page))[0].rules, { ...initial, style: "Keep one next step." });
        await settle(page, { success: true, version: 6 });
        await page.getByText("Reply settings saved.").waitFor();
        await page.reload();
        await page.getByRole("paragraph").filter({hasText: "Keep one next step."}).waitFor();
        await page.getByRole("button", { name: "Brief" }).click();
        await page.getByText("Before · Keep one next step.").waitFor();
        await page.getByRole("button", { name: "Undo style change" }).click();
        await page.getByText("Current style").waitFor();
        assert.deepEqual(await calls(page), []);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
}
test("setup failure keeps changes and gives a no-model option", async t => {
    const page = await open(t, "substo", 320, "simple&failure");
    await page.getByRole("button", { name: "Professional" }).click();
    await page.getByText("Optional AI writing style").click();
    await page.getByRole("button", { name: "Set up with AI" }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.getByRole("button", { name: "Professional" }).getAttribute("aria-pressed"), "true");
    assert.deepEqual(await calls(page), []);
    await page.getByRole("button", { name: "Save for team" }).click();
    assert.match((await calls(page))[0].rules.style, /professional tone/);
});

for (const [realm, width] of [["estio", 663], ["substo", 390]] as const) {
    test(realm + " keeps setup edits through AI settings and profile visits", async t => {
        const page = await open(t, realm, width, "offline");
        const audience = page.getByRole("button", { name: realm === "estio" ? "Property clients" : "Creator partnerships" });
        await audience.press("Enter");
        const picker = page.getByLabel("Reply skill");
        const skill = replySkills(realm)[1];
        await picker.selectOption(skill.id);
        const instructions = page.getByRole("textbox", { name: /Extra instructions for/ });
        await instructions.fill("Preserve my edit.");
        const days = page.getByRole("spinbutton");
        await days.fill("9");
        for (const href of ["/settings/ai", realm === "estio" ? "/admin/onboarding" : "/studio/onboarding"]) {
            const link = page.locator('a[href^="' + href + '"]').first();
            if (await link.getAttribute("target") === "_blank") {
                const [other] = await Promise.all([page.waitForEvent("popup"), link.press("Enter")]);
                await other.waitForLoadState();
                await other.close();
                await page.bringToFront();
            } else {
                await link.press("Enter");
                await page.waitForURL(origin + href + "**");
                await page.goBack();
                await page.getByText("Customize style, skills and follow-ups").click();
            }
            assert.equal(await audience.getAttribute("aria-pressed"), "true");
            assert.equal(await picker.inputValue(), skill.id);
            assert.equal(await instructions.inputValue(), "Preserve my edit.");
            assert.equal(await days.inputValue(), "9");
        }
        assert.deepEqual(await calls(page), []);
    });

    test(realm + " offers offline setup without typing or a model", async t => {
        const page = await open(t, realm, width, "simple&offline&profile");
        assert.equal(await page.getByRole("button", { name: "Set up with AI" }).count(), 0);
        assert.equal(await page.getByText(/Local brands/).count(), 1);
        await page.getByRole("button", { name: realm === "estio" ? "Agencies using our software" : "Creator partnerships" }).press("Enter");
        await page.getByRole("button", { name: "Use these" }).press("Enter");
        assert.deepEqual(await calls(page), []);
        await page.getByText("Try an enquiry", { exact: true }).press("Enter");
        await page.getByText("Example only", { exact: true }).waitFor();
        const skill = replySkills(realm).find(s => s.id === (realm === "estio" ? "product_help" : "partnership"));
        assert.ok(skill);
        assert.equal(await page.getByLabel("Sample customer message").inputValue(), skill.sample);
        await page.getByText("Selected skill · " + skill.title).waitFor();
        await page.getByRole("button", { name: "Save for team" }).press("Enter");
        assert.deepEqual((await calls(page))[0].rules.setup, { role: realm === "estio" ? "product" : "creator", profileVersion: 4 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    });

    test(realm + " rehearses general questions and avoids unrelated fixed replies", async t => {
        const page = await open(t, realm, width, "offline");
        await page.getByText("Try an enquiry", { exact: true }).click();
        const sample = page.getByLabel("Sample customer message");
        const skill = replySkills(realm)[0];
        await sample.fill(skill.sample.replace("Friday", "Monday"));
        assert.equal(await page.getByText(skill.example, { exact: true }).count(), 0);
        const result = await page.getByText("Example only", { exact: true }).locator("..").innerText();
        assert.doesNotMatch(result, /Friday/);
        assert.match(result, /Monday/);
        assert.match(result, /Preferred time/);
        await sample.fill("Do you speak Greek?");
        assert.equal(await page.getByText("Example only", { exact: true }).count(), 1);
        assert.equal(await page.getByText("Next step", { exact: true }).count(), 1);
    });
}

test("returning to a newer version protects both edits and an account change resets the editor", async t => {
    const page = await open(t, "substo", 390);
    const style = page.getByLabel("Writing style");
    await style.fill("My unsaved style");
    await page.evaluate(rules => {
        sessionStorage.setItem("substo-workspace", JSON.stringify({ rules, version: 6 }));
        window.dispatchEvent(new Event("focus"));
    }, { ...initial, style: "Another admin's change" });
    await page.getByRole("alert").filter({ hasText: "Someone changed" }).waitFor();
    await page.getByText("Compare with the latest version").press("Enter");
    await page.getByText("Before · Another admin's change").waitFor();
    assert.equal(await style.inputValue(), "My unsaved style");
    assert.equal(await page.getByRole("button", { name: "Save for team" }).isDisabled(), true);
    assert.deepEqual(await calls(page), []);
    await page.evaluate(() => {
        const fixture = window as unknown as FixtureWindow;
        fixture.account = "second";
        fixture.refresh();
    });
    await style.waitFor({ state: "hidden" });
    await page.getByText("Customize style, skills and follow-ups").click();
    assert.equal(await style.inputValue(), "Another admin's change");
});

test("setup keeps disabled skills, existing instructions, tone and reminder, even when using suggestions", async t => {
    const page = await open(t, "estio", 390, "simple&offline&profile");
    await page.getByText("Inbox drafts · Unavailable").waitFor();
    assert.equal(await page.getByText("Unavailable", { exact: true }).count(), 1);
    assert.equal(await page.getByText("Inbox drafts · Unavailable").count(), 1);
    const legacy = { ...initial, style: "Keep my voice.", disabledSkills: ["viewing_management"],
        instructions: { property_search: "Be specific." }, followUpDays: 11 };
    await page.evaluate(rules => sessionStorage.setItem("estio-workspace", JSON.stringify({ rules, version: 9 })), legacy);
    await page.reload();
    await page.getByRole("button", { name: "Property clients" }).press("Enter");
    assert.equal(await page.getByRole("heading", { name: "Arrange a viewing" }).count(), 0);
    await page.getByRole("button", { name: "Adjust" }).press("Enter");
    await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
    await page.getByRole("button", { name: "Use these" }).press("Enter");
    await page.getByRole("button", { name: "Save for team" }).press("Enter");
    assert.deepEqual(await calls(page), [{ locationId: "estio-workspace", version: 9,
        rules: { ...legacy, setup: { role: "agency", profileVersion: 4 } } }]);
    await settle(page, { success: true, version: 10 });
    await page.getByText("Reply settings saved.").waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Property clients" }).waitFor();
    assert.equal(await page.getByText("Who are you replying to?").count(), 0);
});

test("unknown AI route still offers free practice, with no silent model call", async t => {
    const page = await open(t, "substo", 1280, "simple&unknown");
    await page.getByText("Needs verification", { exact: true }).waitFor();
    await page.getByText("Try an enquiry", { exact: true }).press("Enter");
    await page.getByText("Example only", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Test with AI" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Set up with AI" }).count(), 0);
    assert.deepEqual(await calls(page), []);
});

test("an unverified connection needs an explicit attempt and practice never calls AI for a stop", async t => {
    const page = await open(t, "estio", 390, "simple&verify");
    await page.getByText("Needs verification", { exact: true }).waitFor();
    await page.getByText("Inbox drafts · Unavailable").waitFor();
    await page.getByText("Optional AI writing style").press("Enter");
    await page.getByText(/^This will try your unverified connection/).waitFor();
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).setupCalls), undefined);
    await page.getByRole("button", { name: "Try AI setup" }).press("Enter");
    await page.getByText("What day works for you?").waitFor();
    await page.getByText("Try an enquiry", { exact: true }).press("Enter");
    const sample = page.getByLabel("Sample customer message");
    await sample.fill("Do you speak Greek?");
    const ai = page.getByRole("button", { name: "Test with AI" });
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).practiceCalls), undefined);
    await ai.press("Enter");
    await page.getByText("AI draft · Fixture provider · fixture · workspace").waitFor();
    await sample.fill("Stop contacting me.");
    assert.equal(await ai.count(), 0);
    assert.equal(await page.getByText("Which time zone?").count(), 0);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).practiceCalls), 1);
    assert.deepEqual(await calls(page), []);
});

for (const realm of ["estio", "substo"] as const) {
    test(realm + " has a keyboard-only general setup without any profile or saved role", async t => {
        const page = await open(t, realm, realm === "estio" ? 390 : 663, "simple&offline");
        assert.equal(await page.locator('[aria-pressed="true"]').count(), 0);
        await page.getByRole("button", { name: "Other", exact: true }).press("Enter");
        await page.getByRole("button", { name: "Use these" }).press("Enter");
        const change = page.getByRole("button", { name: "Change", exact: true });
        await page.waitForFunction(() => document.activeElement?.textContent === "Change");
        await change.press("Enter");
        await page.waitForFunction(() => document.activeElement?.textContent === "Other");
        await page.getByRole("button", { name: "Use these" }).press("Enter");
        await page.getByText("Try an enquiry", { exact: true }).press("Enter");
        await page.getByText("General enquiry · No specific skill matched.").waitFor();
        assert.equal(await page.getByLabel("Sample customer message").inputValue(), "Do you have information in Greek?");
        await page.getByRole("button", { name: "Save for team" }).press("Enter");
        assert.deepEqual((await calls(page))[0].rules.setup, { role: "other", profileVersion: 0 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
}

test("conflicting save never overwrites newer team guidance, even with a long profile at 320px", async t => {
    const page = await open(t, "estio", 320, "long&profile&offline");
    const style = page.getByLabel("Writing style");
    await style.fill("My changes");
    const save = page.getByRole("button", { name: "Save for team" });
    await save.press("Enter");
    await page.evaluate(rules => sessionStorage.setItem("estio-workspace", JSON.stringify({ rules, version: 6 })),
        { ...initial, style: "Another admin's version", followUpDays: 20 });
    await settle(page, { success: true, version: 7 });
    await page.getByRole("alert").filter({ hasText: "Someone changed" }).waitFor();
    await page.getByText("Compare with the latest version").press("Enter");
    await page.getByText("Before · Another admin's version").waitFor();
    assert.equal(await style.inputValue(), "My changes");
    assert.equal(await save.isDisabled(), true);
    assert.equal(await page.getByText("Reply settings saved.").count(), 0);
    assert.equal((await calls(page)).length, 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    await page.reload();
    await page.getByText("Customize style, skills and follow-ups").click();
    assert.equal(await style.inputValue(), "Another admin's version");
    assert.equal(await page.getByRole("spinbutton").inputValue(), "20");
});

for (const realm of ["estio", "substo"] as const) {
    test(realm + " keeps fictional answers local and preserves internal work during a hold", async t => {
        const page = await open(t, realm, realm === "estio" ? 320 : 1280, "offline");
        await page.getByText("Try an enquiry", { exact: true }).press("Enter");
        const sample = page.getByLabel("Sample customer message");
        const practice = page.getByText("Try a fictional customer answer", { exact: true });
        await sample.fill("What are your weekday opening hours?");
        await practice.press("Enter");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Opening hours");
        await page.keyboard.press("Enter");
        const hours = page.getByText("The office opens at 9 am and closes at 5 pm on weekdays.", { exact: true });
        await hours.waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await sample.fill("Stop texting me. Is there a way to track the parcel online instead?");
        await page.getByText("Check order tracking internally. Keep outreach on hold.").waitFor();
        assert.equal(await hours.count(), 0);
        assert.equal(await practice.count(), 0);
        await sample.fill("Please stop contacting me by SMS, email and phone. My invoice needs correcting.");
        await page.getByText("Review the billing issue internally. Keep outreach on hold.").waitFor();
        await sample.fill("Where is the office entrance?");
        await practice.press("Enter");
        await page.getByRole("button", { name: "Directions", exact: true }).press("Enter");
        await page.getByText("Use the north entrance beside the clock tower.").waitFor();
        await page.getByRole("button", { name: "Use a recent conversation" }).press("Enter");
        assert.equal(await practice.count(), 0);
        assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).practiceCalls), undefined);
        assert.deepEqual(await calls(page), []);
    });
}

for (const width of [390, 663]) {
    test("long profile keeps the audience choice in view at " + width, async t => {
        const page = await open(t, "substo", width, "profile&broad&offline");
        const audience = page.getByText(/^Business profile · Families/);
        const box = await audience.boundingBox();
        assert.ok(box && box.height <= 44, "Keep the profile teaser within two lines");
        const choice = await page.getByRole("button", { name: "Software users" }).boundingBox();
        assert.ok(choice && choice.y + choice.height <= 480);
        assert.equal(await page.getByRole("link", { name: /Review business profile/ }).getAttribute("target"), "_blank");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
}
