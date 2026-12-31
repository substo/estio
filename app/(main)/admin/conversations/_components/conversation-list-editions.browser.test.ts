import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const directory = resolve("app/(main)/admin/conversations/_components");
const origin = "https://conversations.fixture.invalid";

const fixture = `
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { CrmRealmProvider } from "../../_components/crm-realm";
import { ConversationList } from "./conversation-list";
import { ChatOwnership } from "./chat-ownership";
import { ReplyReview, useReviewedReply } from "./reply-review";
import { useConversationComposerDrafts } from "./use-conversation-composer-drafts";
import { InboundNextSteps } from "./inbound-next-steps";
import { CoordinatorPanel } from "./coordinator-panel";

const params = new URLSearchParams(location.search);
const realm = params.get("realm") || "substo";
const conversation = {
    id: "thread", contactId: "contact", locationId: "brand", contactName: "Sample Contact",
    contactType: "Owner", status: "open", type: "TYPE_EMAIL", unreadCount: 0,
    lastMessageDate: Date.now(), lastMessageBody: "Synthetic message",
    propertyRecommendation: { label: "Property 123", campaignId: "campaign", candidateId: "candidate", count: 1 },
};
const context = { contact: {
    id: "contact", name: "Sample Contact", contactType: "Owner", leadStage: "Viewing",
    companyRoles: [{ id: "role", role: "member", company: { id: "company", name: "Sample Company" } }],
    propertyRoles: [{ id: "property-role", property: { id: "property", title: "Property 123" } }],
} };
window.fixtureCalls = [];

function Fixture() {
    const [contact, setContact] = useState("contact");
    const drafts = useConversationComposerDrafts({
        activeConversationIdRef: { current: contact }, resetKey: contact, accountId: "account", locationId: "brand",
    });
    const insert = text => drafts.setComposerDraftForConversation(contact, text);
    const reviewed = useReviewedReply(contact, drafts.getComposerDraft(contact), insert, () => insert(""));
    window.changeDraft = insert;
    window.changeContact = setContact;
    const [mode, setMode] = useState("chats");
    const [filter, setFilter] = useState("active");
    const [query, setQuery] = useState("");
    const [selectedId, setSelectedId] = useState(null);
    const [selection, setSelection] = useState(false);
    const [selectedIds, setSelectedIds] = useState(new Set());
    const body = params.get("request") || (params.has("brief") ? "Can we arrange a viewing?" : "Which days are free?");
    return <CrmRealmProvider value={realm}>
        {params.has("paste") ? <>
            <ReplyReview paste key={contact} useDraft={reviewed.insert}
                target={{ accountId:"account", locationId:"brand", conversationId:contact, contactId:contact, latestMessageId:null }} />
            {reviewed.undo}
            <textarea aria-label="Composer" value={drafts.getComposerDraft(contact)} onChange={e => insert(e.target.value)}/>
        </> : params.has("ownership") ? <ChatOwnership conversation={conversation} accountId="account"/> :
        params.has("inbound") ? <InboundNextSteps conversationId="thread" contactId={contact} body={body}
            accountId="account" conversation={{ ...conversation, contactId:contact }} onReviewProposal={kind => window.fixtureCalls.push(kind)}
            messages={[{id:"request", dateAdded:new Date().toISOString(), conversationId:"thread",contactId:contact,direction:"inbound",type:"TYPE_EMAIL",body}]}
            requestDraft={async () => { window.fixtureCalls.push("draft"); return "Wednesday"; }}
            useDraft={params.has("typed") ? undefined : text => window.fixtureCalls.push(text)}
        /> : params.has("sidebar") ? <CoordinatorPanel
            locationId="brand" accountId="account" conversation={conversation} selectedConversations={[conversation]}
            initialContactContext={context} initialAgentSummary={{ hasPlan: true, completedPlanSteps: 1, totalPlanSteps: 2 }}
            onDraftApproved={() => {}} onOpenPropertyCampaign={() => window.fixtureCalls.push("property campaign")}
        /> : <ConversationList
            locationId="brand" accountId="account" scope="my" canViewAllContacts={params.has("admin")} canOpenSettings={params.has("admin")}
            onSelectAttention={row => { window.fixtureCalls.push(row.id); setSelectedId(row.id); }}
            conversations={!params.has("empty") && !query && filter === "active" ? [conversation] : []}
            selectedId={selectedId} onSelect={setSelectedId}
            onOpenPropertyCampaign={() => window.fixtureCalls.push("property campaign")}
            deals={params.has("deal") ? [{ id: "deal", title: "Sample deal", stage: "ACTIVE", updatedAt: new Date() }] : []}
            onSelectDeal={setSelectedId}
            viewMode={mode} onViewModeChange={setMode} viewFilter={filter} onViewFilterChange={setFilter}
            searchQuery={query} onSearchChange={setQuery}
            isSelectionMode={selection} selectedIds={selectedIds} onToggleSelectionMode={setSelection}
            onToggleSelect={(id, checked) => setSelectedIds(new Set(checked ? [id] : []))}
            onSelectAll={() => window.fixtureCalls.push("select all")}
            onNewConversationClick={() => window.fixtureCalls.push("new conversation")}
            onBind={() => window.fixtureCalls.push("bind deal")}
            onSyncAllClick={() => window.fixtureCalls.push("sync")}
            onCampaignsClick={() => window.fixtureCalls.push("campaigns")}
            disablePreviewCard
        />}
    </CrmRealmProvider>;
}

createRoot(document.getElementById("root")).render(<Fixture />);
`;

const ownershipActions = `
const params = new URLSearchParams(location.search);
export async function reviewConversationTask(input) {
    if (input.accountId !== "account" || input.locationId !== "brand" || input.latestMessageId !== "request") throw Error();
    if (input.title) {
        window.fixtureCalls.push("bind");
        if (input.reviewId !== "source") throw Error();
        if (params.has("delayTask")) await new Promise(resolve => window.finishTask = resolve);
        window.reviewedFields = { ...input, reviewId:"bound" };
    }
    const taskId = sessionStorage.getItem("saved-" + input.contactId);
    return { success:true, reviewId:input.title ? "bound" : "source", taskId, reminders:0, sync:taskId ? 1 : 0 };
}
export async function createReviewedConversationTask(input) {
    window.fixtureCalls.push("createReviewedConversationTask");
    if (JSON.stringify(input) !== JSON.stringify(window.reviewedFields)) throw Error();
    sessionStorage.setItem("saved-" + input.contactId, "task");
    if (params.has("lostTask")) throw Error("Lost response");
    return { success:true, taskId:"task", reminders:0, sync:1, replayed:false };
}
export async function fetchChatOwnership() {
    window.fixtureCalls.push("fetchChatOwnership");
    const moved = sessionStorage.getItem("transfer");
    const person = { id: "other", label: "Taylor Sample" };
    return moved ? { inbound: 1, owner: person.id, label: person.label, choices: [] }
        : { inbound: 1, owner: "me", label: "Owner", choices: params.has("admin") ? [person] : [] };
}
export async function transferChatOwnership(input) {
    window.fixtureCalls.push("transferChatOwnership");
    await new Promise(resolve => { window.finishTransfer = resolve; });
    sessionStorage.setItem("transfer", JSON.stringify(input));
    if (params.has("lost")) throw Error("Lost response");
}
`;

const actions: Record<string, unknown> = {
    fetchConversationAttention: { rows: [{ conversation: {
        id: "off-page", contactId: "other", locationId: "brand", contactName: "Outside Page",
        lastMessageDate: Date.now(), lastMessageBody: "Synthetic question", unreadCount: 0, type: "TYPE_EMAIL",
    }, reasonAt: Date.now() }], hasMore: false, nextOffset: 40 },
    getEmailSyncProvidersStatus: { providers: [] },
    getAgentPlan: { plan: [] },
    getAgentExecutions: [],
    getAgentExecutionHistoryPage: { items: [
        { id: "execution", traceId: "trace", taskTitle: "Draft reply", createdAt: "2026-12-30T12:00:00Z" },
    ], nextCursor: null, hasMore: false },
    getAgentExecutionDetail: { id: "execution", traceId: "trace", taskTitle: "Draft reply", createdAt: "2026-12-30T12:00:00Z", draftReply: "Saved draft" },
    getContactInsightsAction: [],
    getTraceTreeAction: { name: "Synthetic trace tree", startTime: "2026-12-30T12:00:00Z", latency: 1 },
    getConversationTranscriptUsage: { totalTokens: 0, totalCost: 0, transcriptCount: 0, extractionCount: 0 },
    getContactContext: null,
    findExistingDeal: [],
    generatePlanAction: null,
    executeNextTaskAction: null,
    generateAIDraft: null,
    orchestrateAction: null,
    generateMultiContextDraftAction: null,
    triggerWhatsAppWebBridgeConnection: null,
    createPersistentDeal: null,
    removeConversationFromDeal: null,
    listContactPropertyRecommendationsAction: [],
    generatePropertyMatchCandidateDraftAction: null,
    savePropertyMatchCandidateDraftAction: null,
    sendPropertyMatchCandidateAction: null,
};

const components: Record<string, string> = {
    "../starter-actions": `
        export async function getConversationStarter(input) {
            if (input.accountId !== "account" || input.locationId !== "brand") throw Error();
            if (input.enquiry ? input.latestMessageId !== null : input.latestMessageId !== "request") throw Error();
            if (window.delay) await new Promise(resolve => window.finish = resolve);
            const params = new URLSearchParams(location.search);
            const product = params.has("product");
            const property = !product && params.get("realm") === "estio";
            return { skillId: product ? "product_help" : property ? "viewing_management" : params.has("quote") ? "quote" : "support",
                reply: input.enquiry === "unknown" ? "" : "Which step needs help?", revision: window.revision || "initial",
                next: "Check with support.", brief: { missing: "Check the details.", next: product ? "Ask support." : "Check with the team.",
                    proposal: property ? "viewing" : null } };
        }
    `,
    "../viewing-calendar-actions": `
        export async function reviewViewingCalendar(target, selection) {
            window.fixtureCalls.push(selection ? "calendar read" : "linked listings");
            return { revision: "r1", properties: [{ id: "p", title: "Villa 42" }], timeZone: "Europe/Nicosia",
                suggested: "2027-01-08T15:00", result: selection ? {
                    status: selection.local.endsWith("17:00") ? "busy" : "free", checkedAt: new Date().toISOString(), validFor: 1800,
                } : null };
        }
    `,
    "./mac-reply-review": "export const MacReplyReview = () => null;",
    "./customer-answer-lookup": "export const CustomerAnswerLookup = () => null;",
    "./staff-knowledge-lookup": 'export const StaffKnowledgeLookup = () => <button>Knowledge</button>;',
    "./global-task-list": 'export const GlobalTaskList = () => <div>Brand task list</div>;',
    "@/components/tasks/contact-task-manager": 'export const ContactTaskManager = () => <div>Contact Tasks</div>;',
    "@/components/tasks/contact-viewing-manager": 'export const ContactViewingManager = () => <div>Property Viewings</div>;',
    "../../contacts/_components/edit-contact-dialog": 'export const EditContactDialog = () => <button>Edit contact</button>;',
    "./group-members-list": 'export const GroupMembersList = () => null;',
    "./contact-verification-proposals": 'export const ContactVerificationProposals = () => null;',
    "./contact-requirement-proposals": 'export const ContactRequirementProposals = () => null;',
    "next/link": 'export default function Link(props) { return <a {...props}/>; }',
    "next/dynamic": 'import { lazy, Suspense } from "react"; export default function dynamic(load) { const Component = lazy(async () => ({ default: await load() })); return props => <Suspense><Component {...props}/></Suspense>; }',
};

let browser: Browser;
let js: string;
let css: string;
before(async () => {
    const bundle = await build({
        stdin: { contents: fixture, resolveDir: directory, loader: "tsx" },
        bundle: true, write: false, platform: "browser", jsx: "automatic", format: "esm",
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        plugins: [{
            name: "isolate-conversations",
            setup(build) {
                build.onResolve({ filter: /./ }, ({ path }) => {
                    if (path === "../../tasks/actions" || path === "../attention-actions" || path === "../actions" || path === "../../deals/actions") return { path: "actions", namespace: "fixture" };
                    if (Object.hasOwn(components, path)) return { path, namespace: "fixture" };
                });
                build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
                    contents: path === "actions" ? ownershipActions + Object.entries(actions).map(([name, value]) =>
                        `export async function ${name}() { window.fixtureCalls.push(${JSON.stringify(name)}); return ${JSON.stringify(value)}; }`,
                    ).join("\n") : components[path],
                    loader: "tsx",
                    resolveDir: directory,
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

async function open(t: TestContext, query: string, width = 390) {
    const context = await browser.newContext({
        viewport: { width, height: 844 }, isMobile: width === 390, reducedMotion: "reduce", serviceWorkers: "block",
    });
    const providerReads: string[] = [];
    const errors: string[] = [];
    t.after(async () => {
        await context.close();
        assert.deepEqual(errors, []);
    });
    await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
            switch (url.pathname) {
                case "/": return route.fulfill({ contentType: "text/html", body:
                    '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
                    '<link rel="stylesheet" href="/fixture.css"><div id="root" style="font-family:Arial,sans-serif"></div><script type="module" src="/fixture.js"></script>',
                });
                case "/fixture.js": return route.fulfill({ contentType: "text/javascript", body: js });
                case "/fixture.css": return route.fulfill({ contentType: "text/css", body: css });
                case "/api/admin/conversations/whatsapp-web-bridge-status":
                    providerReads.push(url.pathname);
                    return route.fulfill({ json: { status: "ready" } });
            }
        }
        errors.push(`Unexpected request ${url.href}`);
        return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin + "/?" + query);
    return { page, providerReads };
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as Window & { fixtureCalls: string[] }).fixtureCalls);

test("Substo list preserves generic controls and filters on a phone", async t => {
    const { page, providerReads } = await open(t, "deal");
    assert.equal(await page.getByRole("button", { name: "My Contacts" }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Conversation settings" }).count(), 0);
    const row = page.getByRole("option", { name: /Sample Contact/ });
    await row.waitFor();
    assert.equal(await row.getByText("Lead", { exact: true }).count(), 1);
    assert.equal(await page.getByRole("button", { name: /recommended property/i }).count(), 0);

    const actionsMenu = page.getByRole("button", { name: "Conversation actions" });
    await actionsMenu.press("Enter");
    await page.getByRole("menuitem", { name: "Bind to Deal" }).waitFor();
    assert.equal(await page.getByRole("menuitem", { name: /Sync WhatsApp|Campaigns/ }).count(), 0);
    await page.keyboard.press("Escape");
    await actionsMenu.press("Enter");
    await page.getByRole("menuitem", { name: "Select" }).press("Enter");
    const selectionSearch = page.getByRole("searchbox", { name: "Search contacts to add" });
    await selectionSearch.fill("missing");
    assert.ok(await page.getByRole("checkbox", { name: "Select all visible conversations" }).isDisabled());
    await selectionSearch.press("Escape");
    await page.getByRole("button", { name: "Cancel" }).press("Enter");

    const opener = page.getByRole("button", { name: "Search contacts", exact: true });
    await opener.press("Enter");
    const search = page.getByRole("searchbox", { name: "Search contacts" });
    await search.and(page.locator(":focus")).waitFor();
    await search.fill("missing");
    await page.getByText("No matching conversations").waitFor();
    await search.press("Escape");
    await opener.and(page.locator(":focus")).waitFor();
    await row.waitFor();

    await page.getByRole("button", { name: "Inbox mailbox" }).press("Enter");
    await page.getByRole("menuitem", { name: "Archived" }).press("Enter");
    await page.getByText("No archived conversations").waitFor();

    await page.getByRole("tab", { name: "Deals" }).press("Enter");
    const deal = page.getByRole("button", { name: /Sample deal/ });
    await deal.press("Space");
    assert.equal(await deal.getAttribute("aria-pressed"), "true");
    await page.getByRole("tab", { name: "Tasks" }).press("Enter");
    await page.getByText("Brand task list").waitFor();

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.deepEqual(await calls(page), []);
    assert.deepEqual(providerReads, []);
});

test("Substo sidebar fetches authorized history only when opened", async t => {
    const { page, providerReads } = await open(t, "sidebar");
    await page.getByRole("heading", { name: "Conversation details" }).waitFor();
    await page.getByRole("link", { name: "Sample Company" }).waitFor();
    await page.getByRole("button", { name: "Edit contact" }).waitFor();
    await page.getByRole("button", { name: "Knowledge" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Viewings" }).count(), 0);
    assert.equal(await page.getByText("1/2", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Property 123" }).count(), 0);

    await page.getByRole("button", { name: "Tasks" }).press("Enter");
    await page.getByText("Contact Tasks").waitFor();
    assert.deepEqual(await calls(page), []);

    const history = page.getByRole("button", { name: "AI execution history" });
    await history.press("Enter");
    const dialog = page.getByRole("dialog", { name: "AI Usage Trace" });
    await dialog.getByRole("button", { name: "Load execution details" }).press("Enter");
    await dialog.getByText("Saved draft", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Details loaded", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await history.and(page.locator(":focus")).waitFor();
    assert.deepEqual((await calls(page)).filter(call => call !== "getConversationTranscriptUsage").sort(), [
        "getAgentExecutionDetail", "getAgentExecutionHistoryPage", "getContactInsightsAction",
    ]);
    assert.deepEqual(providerReads, []);
});

test("Empty Deals stays separate from the inbox, and Estio keeps its provider and property controls", async t => {
    const { page, providerReads } = await open(t, "realm=estio", 1440);
    await page.getByText("Online", { exact: true }).waitFor();
    assert.ok(providerReads.length);
    await page.getByRole("button", { name: "Open recommended property Property 123" }).press("Enter");
    assert.ok((await calls(page)).includes("property campaign"));
    assert.equal(await page.getByRole("option", { name: /Sample Contact/ }).getAttribute("aria-selected"), "false");
    await page.getByRole("button", { name: "New conversation" }).press("Enter");
    assert.ok((await calls(page)).includes("new conversation"));
    await page.getByRole("button", { name: "Conversation actions" }).press("Enter");
    await page.getByRole("menuitem", { name: "Sync WhatsApp" }).waitFor();
    await page.getByRole("menuitem", { name: "Campaigns" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Deals" }).press("Enter");
    await page.getByText("No deals yet").waitFor();
    assert.equal(await page.getByRole("option", { name: /Sample Contact/ }).count(), 0);
});

test("Substo offers New conversation in an empty inbox", async t => {
    const { page, providerReads } = await open(t, "empty");
    await page.getByText("No conversations yet").waitFor();
    assert.equal(await page.getByRole("button", { name: "Conversation actions" }).count(), 0);
    await page.getByRole("button", { name: "New conversation" }).press("Enter");
    assert.deepEqual(await calls(page), ["new conversation"]);
    assert.deepEqual(providerReads, []);
});

test("Estio retains the plan, viewing controls and full execution trace", async t => {
    const { page } = await open(t, "realm=estio&sidebar", 1440);
    await page.getByRole("heading", { name: "AI Coordinator" }).waitFor();
    await page.getByText("1/2", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Property 123" }).waitFor();
    await page.getByRole("button", { name: "Viewings" }).press("Enter");
    await page.getByText("Property Viewings").waitFor();
    await page.getByRole("button", { name: "AI execution history" }).press("Enter");
    await page.getByRole("button", { name: "Load full trace" }).press("Enter");
    await page.getByText("Synthetic trace tree").waitFor();
    await page.waitForFunction(() => {
        const recorded = (window as unknown as Window & { fixtureCalls: string[] }).fixtureCalls;
        return ["getAgentPlan", "getAgentExecutions", "getTraceTreeAction"].every(action => recorded.includes(action));
    });
});

test("keyboard users can open a read conversation beyond the first page", async t => {
    const { page } = await open(t, "empty", 390);
    const view = page.getByLabel("Chat view");
    await view.focus();
    await view.press("ArrowDown");
    const row = page.getByRole("option", { name: /Outside Page/ });
    await row.waitFor();
    await row.focus();
    await row.press("Enter");
    assert.ok((await calls(page)).includes("off-page"));
    await view.selectOption("all");
    await page.getByText("No conversations yet", { exact: true }).waitFor();
});

test("an inbound action only drafts on request and requires review before task creation", async t => {
    const { page } = await open(t, "inbound");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Review task").focus();
    assert.deepEqual(await calls(page), []);
    await page.keyboard.press("Enter");
    assert.equal(await page.getByLabel("Task description").inputValue(), "Which days are free?");
    assert.equal(await page.getByLabel("Task title").evaluate(el => el === document.activeElement), true);
    assert.equal(await page.getByLabel("Owner").inputValue(), "me");
    await page.keyboard.press("Shift+Tab");
    assert.ok(await page.getByRole("dialog").evaluate(el => el.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.textContent === "Review task");
    assert.deepEqual(await calls(page), []);
    await button("Review task").click();
    await page.getByLabel("Task title").fill("Check availability");
    await page.getByLabel("Owner").selectOption("unassigned");
    await page.getByText("Unassigned tasks have no reminders.", { exact:false }).waitFor();
    assert.ok(await page.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth));
    await button("Create task").click();
    await page.getByText("Task saved", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => (window as any).reviewedFields.owner), "unassigned");
    await button("Draft a reply").click();
    await page.getByRole("textbox", { name: "Reply" }).fill("Would Friday work?");
    await button("Use in composer").click();
    assert.deepEqual(await calls(page), ["bind", "createReviewedConversationTask", "draft", "Would Friday work?"]);
});

test("a lost task response survives reload without a second create", async t => {
    const { page } = await open(t, "inbound&brief&realm=estio&lostTask", 1440);
    await page.getByRole("button", { name: "Review task" }).click();
    assert.equal(await page.getByLabel("Task title").inputValue(), "Check property access and availability");
    await page.getByText(/GoHighLevel/).waitFor();
    await page.getByLabel(/Due date/).fill("2030-07-12T10:00");
    await page.getByRole("button", { name: "Create task" }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.getByLabel(/Due date/).inputValue(), "2030-07-12T10:00");
    assert.deepEqual(await calls(page), ["bind", "createReviewedConversationTask"]);
    await page.reload();
    await page.getByText("Task saved", { exact:true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Review task" }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Open task" }).getAttribute("href"),
        "/admin/conversations?view=tasks&task=task&id=thread");
    await page.getByText("Queued at creation · 0 reminder jobs · 1 sync job").waitFor();
    assert.deepEqual(await calls(page), []);
});

test("a participant switch cancels a late approval before task creation", async t => {
    const { page } = await open(t, "inbound&delayTask&quote&request=Quote%20for%2012%3F%0A%3E%20old%20thread");
    await page.getByRole("button", { name: "Review task" }).click();
    assert.equal(await page.getByLabel("Task title").inputValue(), "Check the scope and prepare a quote");
    assert.equal(await page.getByLabel("Task description").inputValue(), "Quote for 12?");
    await page.getByRole("button", { name: "Create task" }).click();
    await page.waitForFunction(() => !!(window as any).finishTask);
    await page.evaluate(() => (window as any).changeContact("other"));
    await page.getByRole("dialog").waitFor({ state:"detached" });
    await page.evaluate(() => (window as any).finishTask());
    assert.deepEqual(await calls(page), ["bind"]);
});

test("inbound preview protects a previously typed reply", async t => {
    const { page } = await open(t, "inbound&typed");
    await page.getByRole("button", { name: "Draft a reply" }).click();
    await page.getByRole("button", { name: "Copy reply" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Use in composer" }).count(), 0);
    assert.deepEqual(await calls(page), ["draft"]);
});

test("owner disclosure keeps personal snooze across refresh and allows undo", async t => {
    const { page } = await open(t, "ownership");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Owner and snooze").focus();
    await page.keyboard.press("Enter");
    await button("Tomorrow").click();
    assert.equal(await page.getByLabel("New owner").count(), 0);
    await button("Undo snooze").waitFor();
    await page.reload();
    await button("Owner and snooze").click();
    await button("Undo snooze").click();
    await button("Tomorrow").waitFor();
    assert.deepEqual(await calls(page), ["fetchChatOwnership"]);
});

for (const realm of ["estio", "substo"]) test(realm + " shows the right review actions without side effects", async t => {
    const { page } = await open(t, "inbound&brief&realm=" + realm, realm === "estio" ? 1440 : 390);
    await page.getByRole("button", { name: "Next steps" }).focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("region", { name: "Next steps" });
    await panel.getByRole("button", { name: "Knowledge" }).waitFor();
    assert.deepEqual(await calls(page), []);
    const review = panel.getByRole("button", { name: "Review viewings" });
    if (realm === "estio") {
        await review.click();
        assert.deepEqual(await calls(page), ["viewing"]);
    } else {
        assert.equal(await review.count(), 0);
        assert.equal(await panel.getByText("Check my calendar").count(), 0);
    }
});

for (const realm of ["substo", "estio"]) test(realm + " ownership transfer confirms all chats and verifies the current owner", async t => {
    const lost = realm === "substo";
    const { page } = await open(t, "ownership&admin&realm=" + realm + (lost ? "&lost" : ""), lost ? 390 : 1440);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const check = page.getByRole("alertdialog", { name: "Transfer ownership?" });
    const transfer = button("Transfer");
    await button("Owner and snooze").click();
    await page.getByLabel("New owner").selectOption("other");
    await transfer.focus();
    await page.keyboard.press("Enter");
    await check.waitFor();
    assert.match(await check.innerText(), /Sample Contact and all their chats to Taylor Sample/);
    assert.match(await check.innerText(), /unsaved drafts/i);
    assert.equal(await check.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await page.waitForSelector('[role="alertdialog"] button:focus');
    const focused = () => page.evaluate(() => document.activeElement?.textContent);
    assert.equal(await focused(), "Cancel");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await focused(), "Confirm transfer");
    await page.keyboard.press("Tab");
    assert.equal(await focused(), "Cancel");
    await page.keyboard.press("Escape");
    await check.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.textContent === "Transfer");
    await page.keyboard.press("Enter");
    await button("Cancel").click();
    await check.waitFor({ state: "hidden" });
    assert.deepEqual(await calls(page), ["fetchChatOwnership"]);
    await transfer.click();
    await button("Confirm transfer").click();
    await page.getByText("Transferring ownership…").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByText("Transferring ownership…").isVisible(), true);
    assert.deepEqual(await calls(page), ["fetchChatOwnership", "transferChatOwnership"]);
    const done = () => page.evaluate(() => (window as Window & { finishTransfer?: () => void }).finishTransfer?.());
    if (lost) {
        await done();
        await page.getByRole("alert").waitFor();
        assert.match(await page.getByRole("alert").innerText(), /selected owner now has this contact/);
        assert.deepEqual(await calls(page), ["fetchChatOwnership", "transferChatOwnership", "fetchChatOwnership"]);
    } else {
        await Promise.all([page.waitForEvent("load"), done()]);
        await button("Owner and snooze").click();
    }
    await page.getByText("Owner · Taylor Sample").waitFor();
    assert.equal(await transfer.count(), 0);
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("transfer")!)), {
        accountId: "account", locationId: "brand", contactId: "contact", id: "thread", owner: "me", next: "other",
    });
});

test("admin inbox keeps tools together and exposes contact scope and settings", async t => {
    const { page } = await open(t, "admin");
    const scope = page.getByRole("button", { name: "My Contacts" });
    await scope.press("Enter");
    assert.match(await page.getByRole("menuitem", { name: "All Contacts" }).getAttribute("href") ?? "", /scope=location/);
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("link", { name: "Conversation settings" }).getAttribute("href"), "/settings/conversations?from=crm");
    for (const width of [246, 320, 390, 663]) {
        await page.setViewportSize({ width, height: 750 });
        await page.getByLabel("Chat view").selectOption("reply");
        await page.getByRole("option", {name: /Outside Page/}).waitFor();
        const layout = await page.evaluate(() => {
            const header = document.querySelector(".inbox-tools")!;
            const controls = Array.from(header.querySelectorAll('[aria-label="Inbox tools"] button, select'));
            return { height: header.clientHeight, width: header.scrollWidth,
                rows: controls.map(el => el.getBoundingClientRect().y + el.clientHeight / 2) };
        });
        assert.ok(layout.height < 95 && layout.width <= width, JSON.stringify(layout));
        assert.ok(Math.max(...layout.rows) - Math.min(...layout.rows) < 4, JSON.stringify(layout));
    }
});

for (const width of [320, 390, 663, 1280]) test("temporary enquiry, keyboard review and composer at " + width, async t => {
    const { page } = await open(t, "paste", width);
    const start = page.getByRole("button", { name: "Paste an enquiry" });
    const enquiry = page.getByLabel("Enquiry for this draft only");
    await start.focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector("textarea:focus");
    assert.equal(await enquiry.evaluate(node => node === document.activeElement), true);
    await enquiry.fill("synthetic private source " + "x".repeat(900));
    await page.getByRole("button", { name: "Show reply starter" }).click();
    const reply = page.getByRole("textbox", { name: "Reply", exact: true });
    await reply.waitFor();
    assert.equal(await reply.inputValue(), "Which step needs help?");
    const dialog = page.getByRole("dialog");
    assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    assert.equal(await dialog.getByRole("button", { name: "Send" }).count(), 0);
    await page.getByRole("button", { name: "Clear enquiry" }).click();
    assert.equal(await enquiry.inputValue(), "");
    assert.equal(await reply.count(), 0);
    await enquiry.fill("unknown");
    await page.getByRole("button", { name: "Show reply starter" }).click();
    await page.getByText(/No starter fits/).waitFor();
    assert.equal(await reply.inputValue(), "");
    await reply.fill("Manual reply");
    await page.getByRole("button", { name: "Use in composer" }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.textContent === "Paste an enquiry");
    assert.equal(await page.getByLabel("Composer").inputValue(), "Manual reply");
    const stored = await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]));
    assert.match(stored, /Manual reply/);
    assert.doesNotMatch(stored, /synthetic private source|unknown/);
    await page.getByText("Undo", { exact: true }).click();
    assert.equal(await page.getByLabel("Composer").inputValue(), "");
    await start.click();
    assert.equal(await enquiry.inputValue(), "");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await calls(page), []);
});

test("insertion rechecks server revision and protects concurrent edits", async t => {
    const { page } = await open(t, "paste");
    await page.getByText("Paste an enquiry").click();
    await page.getByLabel("Enquiry for this draft only").fill("source");
    await page.getByText("Show reply starter").click();
    const use = page.getByText("Use in composer");
    await use.waitFor();
    await page.evaluate("window.revision = 'changed'");
    await use.click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.getByLabel("Composer").inputValue(), "");
    await page.evaluate("window.revision = 'initial'; window.delay = true");
    await use.click();
    await page.waitForFunction("!!window.finish");
    await page.evaluate("window.changeDraft('keep me')");
    await use.waitFor({ state: "hidden" });
    await page.evaluate("window.finish()");
    await page.getByText("Copy reply").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByLabel("Composer").inputValue(), "keep me");
});

test("switching participants discards an unfinished enquiry", async t => {
    const { page } = await open(t, "paste");
    await page.getByText("Paste an enquiry").click();
    await page.getByLabel("Enquiry for this draft only").fill("private enquiry");
    await page.evaluate("window.delay = true");
    await page.getByText("Show reply starter").click();
    await page.waitForFunction("!!window.finish");
    await page.evaluate("window.changeContact('other')");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.evaluate("window.finish()");
    await page.getByText("Paste an enquiry").click();
    assert.equal(await page.getByLabel("Enquiry for this draft only").inputValue(), "");
    assert.equal(await page.getByText("Use in composer").count(), 0);
});

test("Estio product support uses server steps and a starter without requesting AI", async t => {
    const { page } = await open(t, "inbound&brief&realm=estio&product");
    await page.getByText("Next steps").click();
    await page.getByText(/Ask support/).waitFor();
    assert.equal(await page.getByText("Review viewings").count(), 0);
    assert.equal(await page.getByText("Check my calendar").count(), 0);
    await page.getByText("Reply starter").click();
    await page.getByText("Use in composer").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.deepEqual(await calls(page), ["Which step needs help?"]);
});

test("viewing calendar is private, opt-in and cleared on time change or expiry", async t => {
    const { page } = await open(t, "inbound&brief&realm=estio", 320);
    await page.getByText("Next steps").click();
    await page.getByText("Review viewings").waitFor();
    const button = page.getByRole("button", { name: "Check my calendar" });
    assert.equal(await button.count(), 1);
    await button.focus();
    await page.keyboard.press("Enter");
    const listing = page.getByLabel("Linked listing");
    await listing.waitFor();
    assert.equal(await listing.inputValue(), "p");
    assert.equal(await listing.locator("option:checked").innerText(), "Villa 42");
    assert.deepEqual(await calls(page), ["linked listings"]);
    const time = page.getByLabel("Viewing time", { exact: false });
    assert.equal(await time.inputValue(), "2027-01-08T15:00");
    const check = page.getByRole("button", { name: "Check Google Calendar" });
    await check.click();
    await page.getByText(/Calendar free/).waitFor();
    await page.getByText(/owner approval/i).first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await time.fill("2027-01-08T16:00");
    assert.equal(await page.getByText(/Calendar free/).count(), 0);
    await check.click();
    await page.getByText(/Calendar free/).waitFor();
    await page.getByText(/Check expired/).waitFor({ timeout: 5000 });
    assert.equal(await page.getByText(/Calendar free/).count(), 0);
    await time.fill("2027-01-08T17:00");
    await check.click();
    await page.getByText(/Calendar busy/).waitFor();
    assert.equal(await page.getByText(/Calendar free/).count(), 0);
    assert.deepEqual(await calls(page), ["linked listings", "calendar read", "calendar read", "calendar read"]);
});
