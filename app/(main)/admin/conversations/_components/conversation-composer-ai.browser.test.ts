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
import { useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { CrmRealmProvider } from "../../_components/crm-realm";
import { ConversationComposer } from "./conversation-composer";
import { useConversationComposerDrafts } from "./use-conversation-composer-drafts";
import { useSuggestedResponseQueue } from "./use-suggested-response-queue";
import { SuggestedResponseQueue } from "./suggested-response-queue";
const trackClientRequest = () => {};

const realm = new URLSearchParams(location.search).get("realm");
const calls = [];
const sent = [];
window.fixture = {
    calls, sent, copied: [], sendOptions: [], guidanceCalls: [],
    preferences: {}, holdRead: false, holdWrite: false, finishRead: null, finishWrite: null,
};
Object.defineProperty(navigator, "clipboard", { value: {
    writeText: async (text) => window.fixture.copied.push(text),
} });

function Fixture() {
    const [thread, setThread] = useState("a");
    const [participant, setParticipant] = useState("");
    const [drafts, setDrafts] = useState({ a: "  See you Tuesday.  ", b: "Original reply in B" });
    const [seed, setSeed] = useState(null);
    const write = (value) => setDrafts((old) => ({ ...old, [thread]: value }));
    const [review, setReview] = useState(false);
    const [sequence, setSequence] = useState(1);
    const activeId = useRef(thread);
    activeId.current = thread;
    const inserts = useConversationComposerDrafts({ accountId: "test", locationId: "location",
        activeConversationIdRef: activeId, resetKey: JSON.stringify([thread, participant, sequence]) });
    const queue = useSuggestedResponseQueue({
        viewMode: "chats", activeConversationId: thread, chatTimelineInitialPainted: review, dealTimelineInitialPainted: false,
        currentDraft: drafts[thread], recipientKey: thread + participant, messageKey: String(sequence),
        insertIntoComposer: inserts.insertSuggestedResponseIntoComposer, trackClientRequest,
    });
    window.fixture.showQueue = () => setReview(true);
    window.fixture.receive = () => setSequence(old => old + 1);
    window.fixture.switchConversation = () => setThread((old) => old === "a" ? "b" : "a");
    window.fixture.switchParticipant = () => setParticipant((old) => old ? "" : "-alternate");
    return <CrmRealmProvider value={realm}>
        <button onClick={window.fixture.switchConversation}>Switch conversation</button>
        <button onClick={() => setSeed({ key: "suggested", body: "Inserted suggestion" })}>Insert suggestion</button>
        {review && <SuggestedResponseQueue items={queue.suggestedResponseQueue}
            onAccept={queue.handleAcceptSuggestedResponse} onReject={queue.handleRejectSuggestedResponse}/>}
        <ConversationComposer conversation={{
            id: thread, contactId: "contact-" + thread + participant, contactEmail: "customer@example.invalid", locationId: "fixture",
            lastMessageChannel: "Email", type: "TYPE_EMAIL",
        }} draft={drafts[thread]} onDraftChange={write} onDraftClear={() => write("")}
            onSendMessage={(text, channel, options) => {
                sent.push({ text, channel });
                window.fixture.sendOptions.push(options);
            }}
            onGenerateDraft={(instruction, model, language, baseDraft, channel, chunk) => new Promise(done => {
                calls.push({ instruction, baseDraft, channel, chunk, done });
            })} onAddActivityEntry={async () => {}} insertDraftSeed={inserts.composerInsertSeed || seed}
        />
        <Toaster />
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
                build.onResolve({ filter: /^(?:\.\.\/|.*conversations\/)actions$/ }, () => ({ path: "actions", namespace: "fixture" }));
                build.onResolve({ filter: /reply-learning-actions$/ }, () => ({ path: "reply-learning", namespace: "fixture" }));
                build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
                build.onLoad({ filter: /^link$/, namespace: "fixture" }, () => ({
                    contents: 'export default function Link(props) { return <a {...props} />; }', loader: "tsx",
                    resolveDir: process.cwd(),
                }));
                build.onLoad({ filter: /^actions$/, namespace: "fixture" }, () => ({
                    contents: `
                        export const listSuggestedResponses = async ({conversationId}) => [{
                            id: "suggestion-" + conversationId, status: "pending", body: "Answer " + conversationId,
                            conversationId, source: "manual", createdAt: new Date().toISOString(),
                            metadata: { guidanceSummary: "Arrange a call · Team style", model: "fixture-model", privateField: "hidden marker" },
                        }];
                        export const acceptSuggestedResponse = async id => new Promise(resolve => {
                            window.fixture.accept = () => resolve({ success: true, id, body: "Late answer" });
                        });
                        export const rejectSuggestedResponse = async () => ({ success: true });
                        export const improveInternalNoteText = async () => ({ success: false });
                        export const getAiModelPickerDefaultsAction = async () => {
                            if (location.search.includes("delayed")) {
                                localStorage.setItem("estio.aiModelSelection.v1.conversation.draft.fixture.user", "chatgpt_subscription:retired");
                                await new Promise(resolve => window.resumeCatalog = resolve);
                            }
                            return { models: [], selectionScope: "fixture.user" };
                        };
                        export const getConversationChannelCapabilities = async () => ({ success: true, capabilities: {
                            Email: { available: true, status: "available" },
                            WhatsApp: { available: false, status: "unavailable", reason: "missing_phone" },
                            SMS: { available: false, status: "unavailable" },
                            SMS_RELAY: { available: false, status: "unavailable" },
                        } });`,
                }));
                build.onLoad({ filter: /^reply-learning$/, namespace: "fixture" }, () => ({
                    contents: `
                        const fixture = () => window.fixture;
                        const read = (contactId) => fixture().preferences[contactId] ?? { text: "", version: null };
                        let version = 0;
                        export const getContactReplyPreference = async (conversationId, contactId) => {
                            fixture().guidanceCalls.push(["read", conversationId, contactId]);
                            const preference = read(contactId);
                            if (fixture().holdRead) {
                                fixture().holdRead = false;
                                await new Promise((resolve) => { fixture().finishRead = resolve; });
                            }
                            return preference;
                        };
                        const waitForWrite = async () => {
                            if (fixture().holdWrite) {
                                fixture().holdWrite = false;
                                await new Promise((resolve) => { fixture().finishWrite = resolve; });
                            }
                        };
                        export const saveContactReplyPreference = async (conversationId, contactId, text, expectedVersion) => {
                            fixture().guidanceCalls.push(["save", conversationId, contactId, text, expectedVersion]);
                            await waitForWrite();
                            if (read(contactId).version !== expectedVersion) {
                                return { success: false, error: "The preference changed. Reload it before saving." };
                            }
                            const preference = { text, version: String(++version) };
                            fixture().preferences[contactId] = preference;
                            return { success: true, ...preference };
                        };
                        export const proposeReplyRule = async (conversationId, contactId, text) => {
                            fixture().guidanceCalls.push(["suggest", conversationId, contactId, text]);
                            await waitForWrite();
                            return { success: true };
                        };`,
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

async function openComposer(t: TestContext, realm: "estio" | "substo", width: number, delayed = false) {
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
    await page.goto(`${origin}/?realm=${realm}${delayed ? "&delayed" : ""}`);
    await page.locator("textarea").first().waitFor().catch((error) => {
        assert.fail(`Composer failed to render: ${errors.join("\n") || error.message}`);
    });
    const reply = page.locator("textarea").first();
    const refine = page.getByRole("button", { name: "Refine", exact: true });
    const undo = page.getByRole("button", { name: "Undo AI draft" });
    const feedback = page.getByRole("textbox", { name: "Feedback for this reply" });
    const guidance = page.getByRole("button", { name: "Reply guidance", exact: true });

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
    const openContactPreference = async () => {
        await refine.press("Enter");
        await page.getByRole("button", { name: "Contact reply preference", exact: true }).press("Enter");
        const dialog = page.getByRole("dialog", { name: "Contact reply preference" });
        await dialog.waitFor();
        return dialog;
    };
    const readGuidanceCalls = () => page.evaluate(() => (window as any).fixture.guidanceCalls);
    return { page, reply, refine, undo, feedback, guidance, submitFeedback, finish, openContactPreference, readGuidanceCalls };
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

test("Substo offers local use once only after a meaningful manual edit", async (t) => {
    const { page, reply, guidance, undo, submitFeedback, finish, readGuidanceCalls } = await openComposer(t, "substo", 390);
    await reply.fill("A fully manual reply.");
    assert.equal(await guidance.count(), 0);
    await submitFeedback("Confirm the date");
    await finish(0, "I can meet Tuesday.");
    await undo.waitFor();
    assert.equal(await guidance.count(), 0);

    await reply.fill("   I can meet TUESDAY!  ");
    assert.equal(await guidance.count(), 0);
    await reply.fill("I can meet Thursday.");
    await guidance.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Reply guidance" });
    const useOnce = dialog.getByRole("button", { name: "Use once" });
    await useOnce.waitFor();
    const bounds = await dialog.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Use once");
    await page.keyboard.press("Shift+Tab");
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Close");
    await page.keyboard.press("Tab");
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Use once");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Reply guidance");
    await page.keyboard.press("Enter");
    await useOnce.press("Enter");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement === document.querySelector("textarea"));
    await reply.fill("I can meet Friday.");
    assert.equal(await guidance.count(), 0);
    await page.getByRole("button", { name: "Copy reply" }).click();
    assert.deepEqual(await page.evaluate(() => (window as any).fixture.copied), ["I can meet Friday."]);
    assert.deepEqual(await readGuidanceCalls(), []);
});

test("Estio saves only explicit guidance, protects newer edits and can remove a preference from the AI menu", async (t) => {
    const {
        page, reply, guidance, refine, undo, submitFeedback, finish, openContactPreference, readGuidanceCalls,
    } = await openComposer(t, "estio", 960);
    const empty = await openContactPreference();
    await empty.getByText("No preference saved.").waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Refine");
    await page.evaluate(() => {
        (window as any).fixture.preferences["contact-a"] = { text: "Older preference", version: "older" };
    });
    await submitFeedback("Confirm the date");
    await finish(0, "I can meet Tuesday.");
    await undo.waitFor();
    await reply.fill("I can meet Thursday after lunch.");
    await guidance.click();
    await page.getByRole("button", { name: "Remember for this contact" }).click();
    const input = page.getByRole("textbox", { name: "New preference" });
    const save = page.getByRole("button", { name: "Save preference" });
    await page.getByText("Older preference", { exact: true }).waitFor();
    assert.equal(await input.inputValue(), "");
    assert.equal(await input.getAttribute("maxlength"), "400");
    assert.equal(await save.isDisabled(), true);
    await input.fill("  Use short paragraphs.  ");
    await page.evaluate(() => {
        (window as any).fixture.preferences["contact-a"] = { text: "Newer preference", version: "newer" };
    });
    await save.click();
    await page.getByRole("alert").getByText("The preference changed. Reload it before saving.").waitFor();
    assert.equal(await input.inputValue(), "  Use short paragraphs.  ");
    assert.equal(await save.isDisabled(), true);
    await page.getByRole("button", { name: "Reload preference" }).click();
    await page.getByText("Newer preference", { exact: true }).waitFor();
    await page.evaluate(() => { (window as any).fixture.holdWrite = true; });
    await save.evaluate((button) => {
        (button as HTMLButtonElement).form?.requestSubmit();
        (button as HTMLButtonElement).form?.requestSubmit();
    });
    await page.getByRole("button", { name: "Saving…" }).waitFor();
    assert.deepEqual(await readGuidanceCalls(), [
        ["read", "a", "contact-a"],
        ["read", "a", "contact-a"],
        ["save", "a", "contact-a", "Use short paragraphs.", "older"],
        ["read", "a", "contact-a"],
        ["save", "a", "contact-a", "Use short paragraphs.", "newer"],
    ]);
    await page.evaluate(() => (window as any).fixture.finishWrite());
    await page.getByText("Contact reply preference saved.", { exact: true }).waitFor();
    assert.equal(await reply.inputValue(), "I can meet Thursday after lunch.");
    await refine.waitFor();
    const review = await openContactPreference();
    await review.getByText("Use short paragraphs.", { exact: true }).waitFor();
    const removePreference = review.getByRole("button", { name: "Remove preference" });
    await removePreference.press("Enter");
    const confirmation = page.getByRole("alertdialog", { name: "Remove contact reply preference?" });
    await confirmation.getByRole("button", { name: "Cancel" }).press("Enter");
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Remove preference");
    assert.equal((await readGuidanceCalls()).filter(([action]: string[]) => action === "save").length, 2);
    await removePreference.press("Enter");
    await confirmation.getByRole("button", { name: "Remove", exact: true }).press("Enter");
    await page.getByText("Contact reply preference removed.", { exact: true }).waitFor();
    assert.deepEqual((await readGuidanceCalls()).at(-1), ["save", "a", "contact-a", "", "1"]);
    const afterRemoval = await openContactPreference();
    await afterRemoval.getByText("No preference saved.").waitFor();
    await page.keyboard.press("Escape");
    await reply.press("Control+Enter");
    await page.waitForFunction(() => (window as any).fixture.sent.length === 1);
    assert.equal(await page.evaluate(() => (window as any).fixture.sendOptions[0]?.agentFeedback ?? null), null);
});

test("A late preference read cannot reappear after changing the selected participant", async (t) => {
    const { page, reply, openContactPreference, readGuidanceCalls } = await openComposer(t, "substo", 960);
    await page.evaluate(() => {
        const fixture = (window as any).fixture;
        fixture.preferences["contact-a"] = { text: "Original participant preference", version: "a" };
        fixture.preferences["contact-a-alternate"] = { text: "Alternate participant preference", version: "b" };
        fixture.holdRead = true;
    });
    const first = await openContactPreference();
    await first.getByText("Loading preference…").waitFor();
    await page.waitForFunction(() => !!(window as any).fixture.finishRead);
    await page.evaluate(() => (window as any).fixture.switchParticipant());
    await first.waitFor({ state: "hidden" });
    const alternate = await openContactPreference();
    await alternate.getByText("Alternate participant preference").waitFor();
    await page.evaluate(() => (window as any).fixture.finishRead());
    assert.equal(await alternate.getByText("Original participant preference").count(), 0);
    await alternate.getByRole("button", { name: "Close" }).click();
    assert.equal(await reply.inputValue(), "  See you Tuesday.  ");
    assert.deepEqual(await readGuidanceCalls(), [
        ["read", "a", "contact-a"], ["read", "a", "contact-a-alternate"],
    ]);
});

test("Substo sends only the typed team rule and ignores success after a conversation switch", async (t) => {
    const { page, reply, undo, guidance, submitFeedback, finish, readGuidanceCalls } = await openComposer(t, "substo", 390);
    await submitFeedback("Confirm the date");
    await finish(0, "I can meet Tuesday.");
    await undo.waitFor();
    await reply.fill("I can meet Thursday at the new venue.");
    await guidance.click();
    await page.getByRole("button", { name: "Suggest a team rule" }).click();
    const dialog = page.getByRole("dialog", { name: "Suggest a team rule" });
    const input = dialog.getByRole("textbox", { name: "Proposed rule" });
    assert.equal(await input.inputValue(), "");
    assert.equal(await input.getAttribute("maxlength"), "400");
    await input.fill("  Confirm the venue before sharing directions.  ");
    await page.evaluate(() => { (window as any).fixture.holdWrite = true; });
    await dialog.getByRole("button", { name: "Submit for review" }).click();
    await page.waitForFunction(() => !!(window as any).fixture.finishWrite);
    assert.deepEqual(await readGuidanceCalls(), [["suggest", "a", "contact-a", "Confirm the venue before sharing directions."]]);
    await page.evaluate(() => (window as any).fixture.switchConversation());
    await dialog.waitFor({ state: "hidden" });
    await page.evaluate(() => (window as any).fixture.finishWrite());
    assert.equal(await reply.inputValue(), "Original reply in B");
    assert.equal(await guidance.count(), 0);
    assert.equal(await page.getByText("Team rule sent for admin review.").count(), 0);

    await submitFeedback("Confirm the new date");
    await finish(1, "I can meet Monday.");
    await undo.waitFor();
    await reply.fill("I can meet Wednesday.");
    await guidance.click();
    await page.getByRole("button", { name: "Suggest a team rule" }).click();
    assert.equal(await input.inputValue(), "");
    await input.fill("Confirm the customer's time zone.");
    await dialog.getByRole("button", { name: "Submit for review" }).click();
    await page.getByText("Team rule sent for admin review.", { exact: true }).waitFor();
    assert.deepEqual((await readGuidanceCalls()).at(-1), ["suggest", "b", "contact-b", "Confirm the customer's time zone."]);
    assert.equal(await reply.inputValue(), "I can meet Wednesday.");
});

for (const change of ["switch", "edit", "incoming", "participant"]) {
    test("late suggestion acceptance cannot overwrite a reply after " + change, async t => {
        const { page, reply } = await openComposer(t, "substo", 390);
        await page.evaluate(() => (window as any).fixture.showQueue());
        await page.getByText("Answer a", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Use and edit" }).click();
        await page.waitForFunction(() => !!(window as any).fixture.accept);
        if (change === "switch") {
            await page.getByRole("button", { name: "Switch conversation" }).click();
            await page.getByText("Answer b", { exact: true }).waitFor();
        } else if (change === "edit") await reply.fill("Manual work");
        else if (change === "incoming") await page.evaluate(() => (window as any).fixture.receive());
        else await page.evaluate(() => (window as any).fixture.switchParticipant());
        const expected = await reply.inputValue();
        await page.evaluate(async () => {
            (window as any).fixture.accept();
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        assert.equal(await reply.inputValue(), expected);
        if (change === "switch") assert.equal(await page.getByText("Answer a", { exact: true }).count(), 0);
    });
}

test("a current suggestion explains its sources and still opens for review", async t => {
    const { page, reply, undo } = await openComposer(t, "substo", 390);
    await page.evaluate(() => (window as any).fixture.showQueue());
    await page.getByText("What shaped this reply?").focus();
    await page.keyboard.press("Enter");
    await page.getByText("Arrange a call · Team style").waitFor();
    await page.getByText("Model · fixture-model").waitFor();
    assert.equal(await page.getByText("hidden marker").count(), 0);
    const original = await reply.inputValue();
    await page.getByRole("button", { name: "Use and edit" }).click();
    await page.evaluate(() => (window as any).fixture.accept());
    await undo.waitFor();
    assert.equal(await reply.inputValue(), "Late answer");
    await undo.click();
    assert.equal(await reply.inputValue(), original);
});

for (const realm of ["estio", "substo"] as const) {
    test(realm + " keeps model and length behind Draft options without changing the reply", async t => {
        const { page, reply } = await openComposer(t, realm, 375);
        const before = await reply.inputValue();
        const trigger = page.getByRole("button", { name: "Draft options" });
        const length = page.getByLabel("AI draft output length");
        assert.equal(await length.count(), 0);
        await trigger.press("Enter");
        await length.waitFor();
        await page.keyboard.press("Escape");
        await trigger.and(page.locator(":focus")).waitFor();
        assert.equal(await reply.inputValue(), before);
        assert.equal(await page.evaluate(() => (window as any).fixture.calls.length), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
}

test("a delayed model list and a retired personal choice both block generation", async t => {
    const { page, reply } = await openComposer(t, "estio", 390, true);
    const before = await reply.inputValue();
    const tryRefine = async () => {
        await page.getByRole("button", { name: "Refine", exact: true }).press("Enter");
        const field = page.getByRole("textbox", { name: "Feedback for this reply" });
        await field.fill("Shorter");
        await field.press("Control+Enter");
    };
    await tryRefine();
    await page.getByText("Checking available models. Try again in a moment.").waitFor();
    await page.evaluate(() => (window as any).resumeCatalog());
    await page.keyboard.press("Escape");
    await tryRefine();
    await page.getByText(/This model is no longer available/).waitFor();
    assert.equal(await page.evaluate(() => (window as any).fixture.calls.length), 0);
    assert.equal(await reply.inputValue(), before);
});
