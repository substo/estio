import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const origin = "https://reply.fixture.invalid";
const fixture = `
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { CrmRealmProvider } from "../../_components/crm-realm";
import { ConversationComposer } from "./conversation-composer";

const realm = new URLSearchParams(location.search).get("realm");
const calls = [];
const sent = [];
window.fixture = { calls, sent, copied: [] };
Object.defineProperty(navigator, "clipboard", { value: {
    writeText: async (text) => window.fixture.copied.push(text),
} });

function Fixture() {
    const [thread, setThread] = useState("a");
    const [drafts, setDrafts] = useState({ a: "  See you Tuesday.  ", b: "Original reply in B" });
    const [seed, setSeed] = useState(null);
    const write = (value) => setDrafts((old) => ({ ...old, [thread]: value }));
    return <CrmRealmProvider value={realm}>
        <button onClick={() => setThread(thread === "a" ? "b" : "a")}>Switch conversation</button>
        <button onClick={() => setSeed({ key: "suggested", body: "Inserted suggestion" })}>Insert suggestion</button>
        <ConversationComposer conversation={{
            id: thread, contactId: thread, contactEmail: "customer@example.invalid", locationId: "fixture",
            lastMessageChannel: "Email", type: "TYPE_EMAIL",
        }} draft={drafts[thread]} onDraftChange={write} onDraftClear={() => write("")}
            onSendMessage={(text, channel) => sent.push({ text, channel })}
            onGenerateDraft={(instruction, model, language, baseDraft, channel, chunk) => new Promise(done => {
                calls.push({ instruction, baseDraft, channel, chunk, done });
            })} onAddActivityEntry={async () => {}} insertDraftSeed={seed}
        />
    </CrmRealmProvider>;
}
createRoot(document.getElementById("root")).render(<Fixture />);
`;

let browser: Browser;
let js: string;
let css: string;

before(async () => {
    const bundle = await build({
        stdin: { contents: fixture, resolveDir: resolve("app/(main)/admin/conversations/_components"), loader: "tsx" },
        bundle: true, write: false, platform: "browser", format: "esm", jsx: "automatic",
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        plugins: [{
            name: "isolate-composer-actions",
            setup(build) {
                build.onResolve({ filter: /conversations\/actions$/ }, () => ({ path: "actions", namespace: "fixture" }));
                build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
                build.onLoad({ filter: /^link$/, namespace: "fixture" }, () => ({
                    contents: 'export default function Link(props) { return <a {...props} />; }', loader: "tsx",
                    resolveDir: process.cwd(),
                }));
                build.onLoad({ filter: /^actions$/, namespace: "fixture" }, () => ({
                    contents: `
                        export const improveInternalNoteText = async () => ({ success: false });
                        export const getAiModelPickerDefaultsAction = async () => ({ models: [] });
                        export const getConversationChannelCapabilities = async () => ({ success: true, capabilities: {
                            Email: { available: true, status: "available" },
                            WhatsApp: { available: false, status: "unavailable", reason: "missing_phone" },
                            SMS: { available: false, status: "unavailable" },
                            SMS_RELAY: { available: false, status: "unavailable" },
                        } });`,
                }));
            },
        }],
    });
    js = bundle.outputFiles[0].text;
    const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
    css = [globals.css, await readFile("components/form/tokens.css", "utf8"), await readFile("components/form/form.css", "utf8")].join("\n");
    browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});

after(async () => { await browser?.close(); });

async function openComposer(t: TestContext, realm: "estio" | "substo", width: number) {
    const context = await browser.newContext({
        viewport: { width, height: 844 }, isMobile: width === 390, reducedMotion: "reduce", serviceWorkers: "block",
    });
    const errors: string[] = [];
    t.after(async () => {
        await context.close();
        assert.deepEqual(errors, []);
    });
    await context.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
            if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: js });
            if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
            if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body:
                '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
                '<link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>',
            });
        }
        errors.push(`Unexpected request ${url.href}`);
        return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
    });
    await page.goto(`${origin}/?realm=${realm}`);
    await page.locator("textarea").first().waitFor().catch((error) => {
        assert.fail(`Composer failed to render: ${errors.join("\n") || error.message}`);
    });
    const reply = page.locator("textarea").first();
    const refine = page.getByRole("button", { name: "Refine", exact: true });
    const undo = page.getByRole("button", { name: "Undo AI draft" });
    const feedback = page.getByRole("textbox", { name: "Feedback for this reply" });

    const submitFeedback = async (text: string) => {
        await refine.press("Enter");
        await feedback.fill(text);
        await feedback.press("Control+Enter");
        await page.getByRole("button", { name: "Refining…", exact: true }).waitFor();
    };
    const finish = async (index: number, draft: string, truncated = false) => {
        await page.evaluate(({ index, draft, truncated }) => {
            const call = (window as any).fixture.calls[index];
            call.chunk(draft);
            call.done({ draft, truncated, routeReason: "Arrange a call", traceId: "internal-trace" });
        }, { index, draft, truncated });
    };
    return { page, reply, refine, undo, feedback, submitFeedback, finish };
}

test("Substo applies feedback to this reply and restores the exact text with Undo", async (t) => {
    const { page, reply, refine, undo, feedback, submitFeedback, finish } = await openComposer(t, "substo", 390);
    await refine.press("Enter");
    await feedback.waitFor();
    const bounds = await feedback.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
    await feedback.fill("Discard these instructions");
    await feedback.press("Escape");
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Refine");

    await submitFeedback("  Keep Tuesday and make the opening warmer.  ");
    await page.waitForFunction(() => document.activeElement === document.querySelector("textarea"));
    assert.deepEqual(await page.evaluate(() => (window as any).fixture.calls.map(({ instruction, baseDraft, channel }: any) => ({ instruction, baseDraft, channel }))), [{
        instruction: "Keep Tuesday and make the opening warmer.", baseDraft: "See you Tuesday.", channel: null,
    }]);
    await page.evaluate(() => {
        const call = (window as any).fixture.calls[0];
        call.chunk("Partial reply");
        call.chunk("", { reset: true });
    });
    assert.equal(await reply.inputValue(), "  See you Tuesday.  ");
    await finish(0, "Looking forward to seeing you Tuesday!");
    await undo.waitFor();
    await page.getByText("Arrange a call", { exact: true }).waitFor();
    await page.getByText("Review before copying", { exact: true }).waitFor();
    assert.equal(await page.getByText(/internal-trace/).count(), 0);
    assert.equal(await reply.inputValue(), "Looking forward to seeing you Tuesday!");
    await page.getByRole("button", { name: "Copy reply" }).click();
    assert.deepEqual(await page.evaluate(() => (window as any).fixture.copied), ["Looking forward to seeing you Tuesday!"]);
    assert.equal(await reply.inputValue(), "Looking forward to seeing you Tuesday!");
    assert.equal(await page.getByRole("button", { name: "Send message", exact: true }).count(), 0);

    await submitFeedback("Make it shorter.");
    await finish(1, "Truncated output", true);
    await refine.waitFor();
    assert.equal(await reply.inputValue(), "Looking forward to seeing you Tuesday!");
    await undo.press("Enter");
    assert.equal(await reply.inputValue(), "  See you Tuesday.  ");
    assert.equal(await undo.count(), 0);
    await refine.press("Enter");
    assert.equal(await feedback.inputValue(), "");
});

test("Late chunks and completion preserve manual edits and cannot finish a newer refinement", async (t) => {
    const { page, reply, undo, submitFeedback, finish } = await openComposer(t, "substo", 960);
    await submitFeedback("First request");
    await reply.fill("Manual change");
    await submitFeedback("Second request");
    await finish(0, "Stale output");
    assert.equal(await reply.inputValue(), "Manual change");
    assert.equal(await page.getByRole("button", { name: "Refining…", exact: true }).isDisabled(), true);
    await finish(1, "New result");
    await undo.waitFor();
    assert.equal(await reply.inputValue(), "New result");
    await undo.click();
    assert.equal(await reply.inputValue(), "Manual change");
});

test("Switching conversations and inserting suggestions clear pending refinement", async (t) => {
    const { page, reply, refine, undo, feedback, submitFeedback, finish } = await openComposer(t, "substo", 960);
    await submitFeedback("Refine thread A");
    const switchConversation = page.getByRole("button", { name: "Switch conversation" });
    await switchConversation.click();
    await refine.waitFor();
    await refine.click();
    assert.equal(await feedback.inputValue(), "");
    await feedback.press("Escape");
    await finish(0, "Late result from thread A");
    assert.equal(await reply.inputValue(), "Original reply in B");
    assert.equal(await undo.count(), 0);
    await switchConversation.click();
    assert.equal(await reply.inputValue(), "  See you Tuesday.  ");
    await submitFeedback("Refine after returning to A");
    await page.getByRole("button", { name: "Insert suggestion" }).click();
    await finish(1, "Late result before suggestion");
    assert.equal(await reply.inputValue(), "Inserted suggestion");
    await undo.click();
    assert.equal(await reply.inputValue(), "  See you Tuesday.  ");
});

test("Estio keyboard delivery sends the editable reply while AI output is pending", async (t) => {
    const { page, reply, undo, submitFeedback, finish } = await openComposer(t, "estio", 390);
    await submitFeedback("Make the reply friendlier.");
    await page.evaluate(() => (window as any).fixture.calls[0].chunk("Unfinished result"));
    assert.equal(await page.evaluate(() => (window as any).fixture.calls[0].channel), "Email");
    await reply.press("Control+Enter");
    await page.waitForFunction(() => (window as any).fixture.sent.length === 1);
    await finish(0, "Late rewrite");
    assert.deepEqual(await page.evaluate(() => (window as any).fixture.sent), [{ text: "See you Tuesday.", channel: "Email" }]);
    assert.equal(await reply.inputValue(), "");
    assert.equal(await undo.count(), 0);
});
