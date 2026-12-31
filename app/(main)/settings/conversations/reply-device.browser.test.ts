import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import tailwindConfig from "../../../../tailwind.config";

const directory = resolve("app/(main)/settings/conversations");
const origin = "https://reply-device.fixture.invalid";
const entry = `
import { createRoot } from "react-dom/client";
import { ReplyDevice } from "./reply-device";
const root = createRoot(document.querySelector("main"));
const props = { accountId: "owner", locationId: "workspace", version: 5, profileVersion: 3,
    realm: location.search.includes("substo") ? "substo" : "estio", dirty: false, busy: false };
window.render = patch => {
    Object.assign(props, patch);
    root.render(<form className="p-4" onSubmit={e => { e.preventDefault(); throw Error("Unexpected save"); }}>
        <ReplyDevice {...props} onApply={style => window.render({dirty:true, style})} />
        <output>{props.style || "Original style"}</output>
    </form>);
};
window.render({});
`;
const actions = `
window.calls = [];
window.mode = new URLSearchParams(location.search).get("mode");
const completed = {status:"completed", model:"Claude · actual-model", example:"What day works?", style:"Use short sentences."};
export async function getReplyDeviceOffer(locationId) {
    window.calls.push(["offer",locationId]);
    if (window.mode === "absent") return null;
    return { token:"a".repeat(64), profile:{ business:"Synthetic studio", audience:"A".repeat(250),
        tone:"Direct", savedStyle:"Be clear." }, sample:"Can we meet?", rulesVersion:5, provider:"Claude · selected-model",
        operations:window.mode === "practice" ? ["rehearsal"] : ["style","rehearsal"] };
}
export async function startReplyDeviceRequest(locationId, input) {
    window.calls.push(["start",locationId,input]);
    if (window.mode === "withdrawn") return {status:"queued"};
    if (window.mode === "lost") throw Error("Lost response");
    if (window.mode === "wait") return new Promise(resolve => window.finish = () => resolve(completed));
    if (input.operation === "rehearsal") return {...completed,style:undefined};
    return completed;
}
export async function readReplyDeviceRequest(locationId, id, cancel = false) {
    window.calls.push(["read",locationId,id,cancel]);
    if (cancel && window.mode === "lost-cancel") throw Error("Lost cancellation");
    if (cancel) return {status:"cancelled"};
    if (window.mode === "withdrawn") return {status:"failed", error:"Check the selected model in AI settings."};
    if (window.mode === "lost") return {status:"running"};
    if (window.mode === "revoked") return {status:"failed", error:"Review current access."};
    if (window.mode === "hold") return new Promise(resolve => window.finish = () => resolve(completed));
    return completed;
}
`;

type Fixture = typeof window & {
    calls: unknown[][];
    mode: string;
    render: (patch: Record<string, unknown>) => void;
    finish: () => void;
};
let browser: Browser;
let script: string;
let css: string;

before(async () => {
    const bundle = await build({
        stdin: { contents: entry, resolveDir: directory, loader: "tsx" }, bundle: true, write: false,
        platform: "browser", format: "esm", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
        plugins: [{ name: "device-fixture", setup(build) {
            build.onResolve({ filter: /^\.\/device-actions$/ }, () => ({ path: "actions", namespace: "fixture" }));
            build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: actions }));
        } }],
    });
    script = bundle.outputFiles[0].text;
    const config = { ...tailwindConfig, content: [resolve(directory, "reply-device.tsx"), { raw: entry, extension: "tsx" }] };
    const globals = await postcss([tailwindcss(config)]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
    css = [globals.css, await readFile("components/form/tokens.css", "utf8"), await readFile("components/form/form.css", "utf8")].join("\n");
    browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

async function open(t: TestContext, mode: string, realm = "estio", width = 390) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width < 500, serviceWorkers: "block" });
    const errors: string[] = [];
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
            if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body:
                '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
                '<link rel="stylesheet" href="/fixture.css"><main class="form-scope"></main><script type="module" src="/fixture.js"></script>' });
            if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: script });
            if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
        }
        errors.push("Unexpected request " + url.href);
        return route.abort();
    });
    await page.clock.install();
    await page.goto(origin + "/?mode=" + mode + "&realm=" + realm);
    await page.waitForFunction(() => (window as Fixture).calls?.length > 0);
    return page;
}

const calls = (page: Page) => page.evaluate(() => (window as Fixture).calls);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function approve(page: Page, label = "Suggest a style") {
    await page.getByText("Use your paired Mac").press("Enter");
    const start = button(page, label);
    assert.ok(await start.isDisabled());
    await page.getByRole("checkbox").press("Space");
    await start.press("Enter");
}

for (const [realm, width] of [["estio", 1280], ["substo", 320]] as const) {
    test(realm + " shows the exact consent inputs, checks the reviewed result and edits without saving", async t => {
        const page = await open(t, "ready", realm, width);
        await page.getByText("Use your paired Mac").press("Enter");
        for (const text of ["Claude · selected-model", "Synthetic studio", "A".repeat(250), "Direct", "Be clear.",
            "Can we meet?", "subscription provider", "four minutes", "No conversation history or contact records are added.", "No reply is sent.", "I approve this one request."]) {
            await page.getByText(text).waitFor();
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(await page.locator("textarea, input:not([type=checkbox])").count(), 0);
        const start = button(page, "Suggest a style");
        assert.ok(await start.isDisabled());
        await page.getByRole("checkbox").press("Space");
        await start.evaluate(el => { (el as HTMLElement).click(); (el as HTMLElement).click(); });
        await page.getByText("Claude · actual-model").waitFor();
        const [, , input] = (await calls(page))[1] as [string, string, { requestId: string }];
        assert.match(input.requestId, /^[0-9a-f-]{36}$/);
        assert.deepEqual(await calls(page), [["offer", "workspace"], ["start", "workspace", {
            requestId: input.requestId, operation: "style", token: "a".repeat(64), consent: true,
        }]]);
        assert.equal(await page.locator("output").innerText(), "Original style");
        await button(page, "Apply style").click();
        await page.locator("output").getByText("Use short sentences.").waitFor();
        assert.deepEqual((await calls(page))[2], ["read", "workspace", input.requestId, false]);
        assert.equal(await page.evaluate(() => sessionStorage.length), 0);
    });
}

test("unavailable offers have no controls and practice cannot change the style", async t => {
    const absent = await open(t, "absent");
    assert.equal(await absent.locator("details").count(), 0);
    const page = await open(t, "practice", "substo");
    await approve(page, "Practice a reply");
    await page.getByText("What day works?", { exact: false }).waitFor();
    assert.equal(await button(page, "Apply style").count(), 0);
    assert.equal(await page.locator("output").innerText(), "Original style");
    assert.equal(((await calls(page))[1][2] as { operation: string }).operation, "rehearsal");
});

test("a withdrawn model stops polling and preserves the style until an explicit new request", async t => {
    const page = await open(t, "withdrawn", "substo", 320);
    await approve(page);
    await page.getByText("Waiting for your Mac.").waitFor();
    await page.clock.fastForward(2100);
    await page.getByText("Check the selected model in AI settings.").waitFor();
    await page.clock.fastForward(12_000);
    assert.deepEqual((await calls(page)).map(call => call[0]), ["offer", "start", "read"]);
    assert.equal(await button(page, "Apply style").count(), 0);
    assert.equal(await page.locator("output").innerText(), "Original style");
    await button(page, "Close").press("Enter");
    await page.getByText("Use your paired Mac").press("Enter");
    assert.ok(await button(page, "Suggest a style").isDisabled());
});

test("lost start response polls the same UUID, reload reconciles and cancel never restarts", async t => {
    const page = await open(t, "lost");
    await approve(page);
    await button(page, "Check status").waitFor();
    assert.equal(await button(page, "Suggest a style").count(), 0);
    const id = ((await calls(page))[1][2] as { requestId: string }).requestId;
    const stored = await page.evaluate(() => JSON.stringify(sessionStorage));
    assert.ok(stored.includes(id));
    assert.doesNotMatch(stored, /Synthetic|Direct|clear|meet|aaaaaaa|actual-model|sentences/);
    await page.clock.fastForward(5100);
    await page.getByText("Your Mac is preparing an example.").waitFor();
    assert.deepEqual((await calls(page)).slice(2), [["read", "workspace", id, false]]);
    await page.reload();
    await page.getByText("Your Mac is preparing an example.").waitFor();
    await button(page, "Cancel request").click();
    await page.getByText("Request cancelled.").waitFor();
    assert.deepEqual(await calls(page), [["read", "workspace", id, false], ["read", "workspace", id, true]]);
    await button(page, "Close").click();
    await page.getByText("Use your paired Mac").press("Enter");
    assert.ok(await button(page, "Suggest a style").isDisabled());
});

test("late success cannot replace cancellation or an expired request", async t => {
    for (const cancel of [true, false]) {
        const page = await open(t, "wait");
        await approve(page);
        await button(page, "Cancel request").waitFor();
        if (cancel) await button(page, "Cancel request").click();
        else await page.clock.fastForward(240_001);
        const message = page.getByText(cancel ? "Request cancelled." : "Request expired.", { exact: false });
        await message.waitFor();
        await page.evaluate(() => (window as Fixture).finish());
        await page.clock.fastForward(10_000);
        assert.ok(await message.isVisible());
        assert.equal(await button(page, "Apply style").count(), 0);
        assert.equal((await calls(page)).filter(([name]) => name === "start").length, 1);
    }
});

test("recheck rejects access loss and protects newer edits during Apply", async t => {
    const page = await open(t, "revoked");
    await approve(page);
    await button(page, "Apply style").click();
    await page.getByText("Review current access.").waitFor();
    assert.equal(await page.locator("output").innerText(), "Original style");
    const editing = await open(t, "hold");
    await approve(editing);
    await button(editing, "Apply style").click();
    await editing.waitForFunction(() => !!(window as Fixture).finish);
    await editing.evaluate(() => (window as Fixture).render({ dirty: true, style: "Manual edit" }));
    await editing.getByText("Settings changed.", { exact: false }).waitFor();
    await editing.evaluate(() => (window as Fixture).finish());
    await editing.clock.fastForward(1000);
    assert.equal(await editing.locator("output").innerText(), "Manual edit");
    assert.equal(await button(editing, "Apply style").count(), 0);
});

test("another account never inherits a pending result or receipt", async t => {
    const page = await open(t, "wait");
    await approve(page);
    await button(page, "Cancel request").waitFor();
    await page.evaluate(() => (window as Fixture).render({ accountId: "another" }));
    await page.waitForFunction(() => (window as Fixture).calls.length === 3);
    await page.evaluate(() => (window as Fixture).finish());
    await page.clock.fastForward(5000);
    assert.deepEqual((await calls(page))[2], ["offer", "workspace"]);
    assert.equal(await page.getByText("What day works?", { exact: false }).count(), 0);
});

test("an uncertain cancellation remains bound to the receipt after reload and hides late output", async t => {
    const page = await open(t, "wait");
    await approve(page);
    await page.evaluate(() => { (window as Fixture).mode = "lost-cancel"; });
    await button(page, "Cancel request").click();
    await button(page, "Check status").waitFor();
    const id = ((await calls(page))[1][2] as { requestId: string }).requestId;
    await page.reload();
    await page.getByText("We discarded the result.", { exact: false }).waitFor();
    assert.deepEqual(await calls(page), [["read", "workspace", id, false]]);
    assert.equal(await button(page, "Apply style").count(), 0);
    assert.equal(await page.getByText("What day works?", { exact: false }).count(), 0);
});

test("edits reset consent and a changed profile blocks a previous result", async t => {
    const page = await open(t, "ready");
    await page.getByText("Use your paired Mac").press("Enter");
    await page.getByRole("checkbox").check();
    await page.evaluate(() => (window as Fixture).render({ dirty: true }));
    await page.getByText("Save or undo", { exact: false }).waitFor();
    await page.evaluate(() => (window as Fixture).render({ dirty: false }));
    assert.equal(await page.getByRole("checkbox").isChecked(), false);
    await page.getByRole("checkbox").check();
    await button(page, "Suggest a style").click();
    await button(page, "Apply style").waitFor();
    await page.evaluate(() => (window as Fixture).render({ profileVersion: 4 }));
    await page.getByText("Settings changed.", { exact: false }).waitFor();
    assert.equal(await button(page, "Apply style").count(), 0);
    assert.equal(await page.getByText("What day works?", { exact: false }).count(), 0);
});
