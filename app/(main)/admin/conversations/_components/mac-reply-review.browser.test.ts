import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import tailwindConfig from "../../../../../tailwind.config";

const directory = resolve("app/(main)/admin/conversations/_components");
const origin = "https://mac-review.fixture.invalid";
const entry = `
import { createRoot } from "react-dom/client";
import { MacReplyReview } from "./mac-reply-review";
const root = createRoot(document.querySelector("main"));
const target = { locationId:"workspace", accountId:"staff", conversationId:"chat", contactId:"contact",
    latestMessageId:"message", channel:"Email" };
window.state = { userId:"staff", sessionId:"session", actor:null };
window.render = (patch, session) => {
    Object.assign(target, patch); Object.assign(window.state, session);
    root.render(<><button>Other</button><MacReplyReview target={{...target}}/><output>Manual edit</output></>);
};
window.render(window.mode === "paste" ? {enquiry:"private paste"} : {});
`;
const actions = `
window.calls = [];
window.mode = new URLSearchParams(location.search).get("mode");
Object.defineProperty(navigator, "clipboard", {value: {writeText: async value => window.calls.push(["copied", value])}});
const draft = {status:"completed", reply:"Would you like an example?"};
export async function getMacReplyOffer(target) {
    window.calls.push(["offer",target.latestMessageId]);
    if (window.mode === "absent") return null;
    return { requestId:crypto.randomUUID(), token:"b".repeat(64), provider:"Claude subscription", device:"My Mac",
        message:"How does it work? " + "X".repeat(350), style:"Friendly.", procedure:"Ask one question." };
}
export async function startMacReply(target, input) {
    window.calls.push(["start",target.latestMessageId,input]);
    if (window.mode === "lost") throw Error("Lost response");
    if (window.mode === "hold") return new Promise(resolve => window.finish = () => resolve(draft));
    return draft;
}
export async function readMacReply(target, id, cancel=false) {
    window.calls.push(["read",target.latestMessageId,id,cancel]);
    if (cancel && window.mode === "lost-cancel") throw Error("Interrupted");
    if (cancel) return {status:"cancelled"};
    if (window.mode === "lost") return {status:"running"};
    if (window.mode === "revoke") return {status:"failed"};
    if (window.mode === "changed") return {...draft,reply:"Unexpected revision"};
    if (window.mode === "slow-copy") return new Promise(resolve => window.finish = () => resolve(draft));
    return draft;
}
`;

type Fixture = typeof window & {
    calls: unknown[][];
    mode: string;
    render: (patch: Record<string, unknown>, session?: Record<string, unknown>) => void;
    finish: () => void;
};
let browser: Browser;
let script: string;
let css: string;
before(async () => {
    const bundle = await build({
        stdin: { contents: entry, resolveDir: directory, loader: "tsx" }, bundle: true, write: false,
        platform: "browser", format: "esm", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
        plugins: [{ name: "fixture", setup(build) {
            const mocks: Record<string, string> = {
                "../mac-reply-actions": actions,
                "@clerk/nextjs": "export const useAuth = () => window.state",
                "../../_components/crm-realm": "export const useCrmRealm = () => location.search.includes('substo') ? 'substo' : 'estio'",
            };
            build.onResolve({ filter: /.*/ }, ({ path }) => path in mocks ? { path, namespace: "fixture" } : undefined);
            build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents:mocks[path] }));
        } }],
    });
    script = bundle.outputFiles[0].text;
    const config = { ...tailwindConfig, content: [resolve(directory, "mac-reply-review.tsx"), "components/ui/{button,dialog}.tsx"] };
    css = (await postcss([tailwindcss(config)]).process(await readFile("app/globals.css", "utf8"), {from:"app/globals.css"})).css;
    browser = await chromium.launch({ channel: "chrome", args:["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

async function open(t: TestContext, mode: string, width = 390) {
    const page = await browser.newPage({ viewport: { width, height: 640 }, serviceWorkers:"block" });
    const errors: string[] = [];
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    page.setDefaultTimeout(4000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
            if (url.pathname === "/") return route.fulfill({ contentType:"text/html", body:
                '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
                '<link rel="stylesheet" href="/fixture.css"><main></main><script type="module" src="/fixture.js"></script>' });
            if (url.pathname === "/fixture.js") return route.fulfill({ contentType:"text/javascript", body:script });
            if (url.pathname === "/fixture.css") return route.fulfill({ contentType:"text/css", body:css });
        }
        errors.push("Unexpected request " + url.href);
        return route.abort();
    });
    await page.clock.install();
    await page.goto(origin + "/?mode=" + mode + "&realm=" + (width === 320 ? "substo" : "estio"));
    await page.locator("output").waitFor();
    if (mode === "absent") await page.waitForFunction(() => (window as Fixture).calls.length === 1);
    else if (mode !== "paste") await button(page,"Draft on Mac").press("Enter");
    return page;
}

const calls = (page: Page) => page.evaluate(() => (window as Fixture).calls);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact:true });
const click = async (page: Page) => {
    await page.getByRole("checkbox").press("Space");
    await button(page,"Send to my Mac").evaluate(el => { (el as HTMLElement).click(); (el as HTMLElement).click(); });
};
const reviewed = "Would you like an example?";

for (const width of [320,1280]) {
    test("explicit single use, keyboard, exact consent and fresh copy at " + width, async t => {
        const page = await open(t,"ready",width);
        const dialog = page.getByRole("dialog");
        await page.getByRole("checkbox").waitFor();
        for (const text of ["Claude subscription","My Mac","How does it work? " + "X".repeat(350),"Ask one question.",
            "Friendly.", "provider may keep", "four minutes"]) assert.ok((await dialog.innerText()).includes(text));
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.contains(document.activeElement)));
        assert.ok(await button(page,"Send to my Mac").isDisabled());
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
        await page.getByRole("checkbox").press("Space");
        await page.keyboard.press("Escape");
        await page.waitForSelector('main button:focus');
        assert.equal(await button(page,"Draft on Mac").evaluate(el => el === document.activeElement), true);
        await button(page,"Draft on Mac").press("Enter");
        assert.ok(await button(page,"Send to my Mac").isDisabled());
        await click(page);
        await page.getByText(reviewed).waitFor();
        const started = (await calls(page)).filter(([name]) => name === "start");
        assert.equal(started.length,1);
        const {requestId} = started[0][2] as {requestId:string};
        assert.match(requestId,/^[a-f0-9-]{36}$/);
        assert.deepEqual(started[0],["start","message",{requestId,consent:true,token:"b".repeat(64)}]);
        await button(page,"Copy draft").press("Enter");
        await page.getByText("Copied.",{exact:false}).waitFor();
        assert.deepEqual((await calls(page)).slice(-2),[["read","message",requestId,false],["copied",reviewed]]);
        assert.equal(await page.locator("output").innerText(),"Manual edit");
        const storage = await page.evaluate(() => JSON.stringify([sessionStorage,localStorage]));
        assert.ok(storage.includes(requestId));
        assert.doesNotMatch(storage,/XXX|Friendly|Would you|Ask one|bbbb|Claude/);
    });
}

test("no control without an eligible device or for temporary enquiries", async t => {
    for (const mode of ["absent","paste"]) {
        const page = await open(t,mode);
        assert.equal(await button(page,"Draft on Mac").count(),0);
        if (mode === "paste") assert.deepEqual(await calls(page),[]);
    }
});

test("lost submission recovers by receipt without another start, including after reload", async t => {
    const page = await open(t,"lost");
    await click(page);
    await page.getByText("We lost confirmation.",{exact:false}).waitFor();
    const id = ((await calls(page)).find(([name]) => name === "start")![2] as { requestId:string }).requestId;
    await page.clock.fastForward(5100);
    await page.getByText("Your Mac is drafting a reply.").waitFor();
    assert.deepEqual((await calls(page)).slice(-1),[["read","message",id,false]]);
    await page.reload();
    await button(page,"Draft on Mac").click();
    await page.getByText("Your Mac is drafting a reply.").waitFor();
    await button(page,"Cancel request").click();
    await page.getByText("Request cancelled.").waitFor();
    assert.deepEqual(await calls(page),[["read","message",id,false],["read","message",id,true]]);
});

test("expiry and cancellation discard late results", async t => {
    for (const mode of ["expire","cancel","lost-cancel"]) {
        const page = await open(t,"hold");
        await click(page);
        await button(page,"Cancel request").waitFor();
        if (mode === "expire") await page.clock.fastForward(240001);
        else {
            await page.evaluate(value => { (window as Fixture).mode = value; },mode);
            await button(page,"Cancel request").click();
        }
        if (mode === "lost-cancel") {
            await page.getByText("We lost confirmation.",{exact:false}).waitFor();
            await page.clock.fastForward(5100);
        }
        const notice = page.getByText(mode === "expire" ? "request expired" : mode === "cancel" ? "Request cancelled."
            : "We discarded it.",{exact:false});
        await notice.waitFor();
        await page.evaluate(() => (window as Fixture).finish());
        await page.clock.fastForward(1000);
        assert.ok(await notice.isVisible());
        assert.equal(await page.getByText(reviewed).count(),0);
    }
});

test("access loss and changed replies cannot reach the clipboard", async t => {
    for (const mode of ["revoke","changed"]) {
        const page = await open(t,mode);
        await click(page);
        await button(page,"Copy draft").click();
        await page.getByText("We could not verify",{exact:false}).waitFor();
        assert.equal(await page.getByText(reviewed).count(),0);
        assert.equal((await calls(page)).filter(([name]) => name === "copied").length,0);
    }
});

test("late validation cannot copy into a new account, a changed chat or a closed review", async t => {
    for (const mode of ["session","target","closed"]) {
        const page = await open(t,"slow-copy");
        await click(page);
        await button(page,"Copy draft").click();
        await page.waitForFunction(() => !!(window as Fixture).finish);
        if (mode === "closed") await page.keyboard.press("Escape");
        else await page.evaluate(value => value === "session" ? (window as Fixture).render({}, {userId:"other"})
            : (window as Fixture).render({latestMessageId:"new"}),mode);
        await page.getByRole("dialog").waitFor({state:"detached"});
        await page.evaluate(() => (window as Fixture).finish());
        await page.clock.fastForward(1000);
        assert.equal((await calls(page)).filter(([name]) => name === "copied").length,0);
    }
});

test("a confirmed cancellation allows a new review with fresh consent", async t => {
    const page = await open(t,"hold");
    await click(page);
    await button(page,"Cancel request").click();
    await page.getByText("Request cancelled.").waitFor();
    await page.keyboard.press("Escape");
    await button(page,"Draft on Mac").click();
    assert.ok(await button(page,"Send to my Mac").isDisabled());
    assert.equal((await calls(page)).filter(([name]) => name === "start").length,1);
});
