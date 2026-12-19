import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { subjectConflict } from "@/lib/build/talk-subject";
import { workspaceNode, type WorkspaceNode } from "@/lib/build/workspace-view";
import type { Job } from "./progress";
import type { Talk } from "./talk";

const origin = "https://dearbuild.fixture.invalid";
const transcript = "Private conversation transcript";
const mapEntry = "Private feature fixture";
const memory = "Private memory fixture";
const filePaths = ["src/one.ts", "src/two.ts"];
const docPaths = ["one.md", "two.md"];
const at = "2026-12-19T12:00:00.000Z";
const activeTalk: Talk = {
  id: "active", title: "Private active conversation", state: "thinking", threadId: null,
  profile: null, messages: [{ id: "message", role: "owner", text: transcript }],
  plan: null, error: null, updatedAt: at,
};
const archivedTalk: Talk = { ...activeTalk, id: "past", title: "Private archived conversation", state: "archived" };
const node: WorkspaceNode = {
  id: "fixture-feature", revision: 1,
  spec: { name: mapEntry, purpose: "Fixture purpose", kind: "feature", product: "studio", app: "both" },
};
const job: Job = {
  id: "job", key: "job", revision: 1, state: "review", createdAt: at, updatedAt: at, attempt: null,
  spec: {
    title: "Private job fixture", outcome: "Fixture result", reason: "Fixture reason",
    scope: filePaths, nodeIds: [node.id], acceptance: ["Review"], baseRevision: "a".repeat(40),
    endpoint: "review", taskType: "review", profileId: "fixture", quality: 2, tools: ["git-read"], owner: "estio-build",
  },
  checkpoint: {
    t3: { threadId: "fixture-thread" },
    review: filePaths.map(path => ({ path, change: "added", size: 20 })),
  },
};
const snapshot = {
  control: { paused: false, revision: 1, profiles: [], worker: {
    memory: [{ id: "note", kind: "note", text: memory, at }],
    docs: { files: docPaths.map(path => ({ path, size: 20 })) },
  } },
  nodes: [node], edges: [], jobs: [job], talks: [activeTalk], pastTalks: [archivedTalk],
};
const empty = { control: null, nodes: [], edges: [], jobs: [] };

type Call = { url: string; method: string; input: unknown; signal: AbortSignal };
declare global {
  interface Window {
    dearBuildFixture: {
      calls: Call[];
      reply: (index: number, status: number, value: unknown, plain?: boolean) => void;
      disconnect: (index: number) => void;
      refreshes: number;
    };
  }
}

let browser: Browser, js: string, css: string;
before(async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import Workspace from "./app/(main)/dearbuild/workspace";
      import Design from "./app/(main)/dearbuild/design/design-page";
      const pending = [];
      const fixture = window.dearBuildFixture = {
        calls: [], refreshes: 0,
        reply(index, status, value, plain) {
          pending[index].resolve(new Response(plain ? value : JSON.stringify(value), { status }));
        },
        disconnect(index) { pending[index].reject(new TypeError("Mock network failure")); },
      };
      // The fixture can finish a response after abort to exercise the client response guard.
      window.fetch = (url, options) => {
        if (!url.startsWith("/api/build")) throw new Error("Unexpected fetch " + url);
        fixture.calls.push({ url, method: options.method ?? "GET",
          input: options.body ? JSON.parse(options.body) : null, signal: options.signal });
        return new Promise((resolve, reject) => pending.push({ resolve, reject }));
      };
      createRoot(document.querySelector("#root")).render(location.pathname.endsWith("/design")
        ? <Design recorded={null} /> : <Workspace />);
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", format: "esm",
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "stub-design-router",
      setup(plugin) {
        plugin.onResolve({ filter: /^next\/navigation$/ }, ({ path }) => ({ path, namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: "export const useRouter = () => ({ refresh() { window.dearBuildFixture.refreshes++; } });",
        }));
      },
    }],
  });
  js = bundle.outputFiles[0].text;
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  css = [
    globals.css,
    ...await Promise.all(["components/form/tokens.css", "components/form/form.css", "app/(main)/dearbuild/design/design-page.css"]
      .map(path => readFile(path, "utf8"))),
  ].join("\n");
  browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

async function open(t: TestContext, { width = 1440, design = false, hash = "" } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, serviceWorkers: "block" });
  const errors: string[] = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  let documents = 0;
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: js });
      if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
      if (["/dearbuild", "/dearbuild/design"].includes(url.pathname)) {
        documents++;
        return route.fulfill({ contentType: "text/html", body: `
          <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
          <link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>
        ` });
      }
    }
    errors.push("Unexpected request " + url.href);
    return route.abort();
  });
  await page.clock.install();
  await page.goto(origin + (design ? "/dearbuild/design" : "/dearbuild") + hash);
  assert.deepEqual(errors, []);
  return { page, documents: () => documents };
}

async function call(page: Page, index: number, url = "/api/build", input: unknown = null) {
  await page.waitForFunction(i => window.dearBuildFixture?.calls.length > i, index);
  const actual = await page.evaluate(i => {
    const { url, method, input } = window.dearBuildFixture.calls[i];
    return { url, method, input };
  }, index);
  assert.deepEqual(actual, { url, method: input ? "POST" : "GET", input });
}

function reply(page: Page, index: number, status: number, value: unknown, plain = false) {
  return page.evaluate(({ index, status, value, plain }) => window.dearBuildFixture.reply(index, status, value, plain),
    { index, status, value, plain });
}

async function populate(page: Page, data = snapshot) {
  await call(page, 0);
  await reply(page, 0, 200, data);
  await page.getByText(mapEntry, { exact: true }).waitFor();
}

async function denied(page: Page) {
  const alert = page.getByRole("alert").filter({ hasText: "DearBuild access denied" });
  await alert.waitFor();
  assert.match(await alert.innerText(), /authorized Estio account/);
  await page.waitForFunction(() => document.activeElement?.textContent === "Reload DearBuild");
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Settings", exact: true }).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "Product", exact: true }).count(), 0);
  assert.doesNotMatch(await page.locator("body").textContent() ?? "", /Private |private submitted|private draft|late response|Raw denial/);
  assert.equal(await page.getByRole("navigation", { name: "DearBuild" }).getByRole("link").count(), 3);
}

async function pollingStopped(page: Page, count: number) {
  await page.clock.fastForward(46_000);
  assert.deepEqual(await page.evaluate(() => window.dearBuildFixture.calls.map(c => c.signal.aborted)), Array(count).fill(true));
}

test("an older snapshot denial clears private content, blocks a late success, and permits a fresh document", async t => {
  const { page, documents } = await open(t, { width: 390 });
  await populate(page);
  await page.getByText(`${job.spec.title} is ready`, { exact: true }).waitFor();
  await page.getByText("Playbook: how the agents work").click();
  await page.locator("summary").filter({ hasText: "Product memory · 1" }).click();
  await page.getByText(memory, { exact: true }).waitFor();
  const opener = page.getByRole("button", { name: activeTalk.title, exact: false });
  await opener.press("Enter");
  await page.getByRole("dialog").getByText(transcript, { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(await opener.evaluate(el => el === document.activeElement), true);
  await opener.press("Enter");
  await page.getByRole("dialog").getByText(transcript, { exact: true }).waitFor();
  await page.getByRole("textbox", { name: "Message" }).fill("private draft");

  for (let i = 1; i <= 3; i++) {
    await page.clock.runFor(3000);
    await call(page, i);
  }
  await reply(page, 3, 200, snapshot);
  await reply(page, 1, 403, "Raw denial body", true);
  await denied(page);
  await reply(page, 2, 200, snapshot);
  await pollingStopped(page, 4);
  await denied(page);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  const reload = page.getByRole("button", { name: "Reload DearBuild" });
  await Promise.all([page.waitForNavigation(), reload.press("Enter")]);
  assert.equal(documents(), 2);
  assert.equal(page.url(), origin + "/dearbuild");
  await call(page, 0);
  await reply(page, 0, 200, empty);
  await page.getByText("Nothing here yet.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
});

test("snapshot 500 and transport failures retain the workspace and allow retry", async t => {
  const { page } = await open(t);
  await populate(page, { ...snapshot, talks: [] });
  await page.clock.runFor(15000);
  await call(page, 1);
  await reply(page, 1, 500, { error: "Fixture outage" });
  const warning = page.getByRole("status").filter({ hasText: "The workspace shows the last loaded data." });
  await warning.waitFor();
  await page.getByText(mapEntry, { exact: true }).waitFor();
  const retry = page.getByRole("button", { name: "Retry refresh" });
  await retry.click();
  await call(page, 2);
  await page.evaluate(() => window.dearBuildFixture.disconnect(2));
  await page.getByText(mapEntry, { exact: true }).waitFor();
  await warning.waitFor();
  await retry.click();
  await call(page, 3);
  await reply(page, 3, 200, empty);
  await warning.waitFor({ state: "detached" });
  await page.getByText("Nothing here yet.", { exact: false }).waitFor();
});

test("a queue command denial prevents the fallback refresh", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByRole("button", { name: "Pause queue" }).click();
  await call(page, 1, "/api/build", { action: "pause", paused: true });
  await reply(page, 1, 403, { error: "Raw denial" });
  await denied(page);
  await pollingStopped(page, 2);
});

test("a transcript refresh retains an open archive during a 500 and discards it on a 401", async t => {
  const { page } = await open(t);
  await populate(page, { ...snapshot, talks: [] });
  await page.getByRole("button", { name: "Past conversations · 1" }).click();
  await page.getByRole("button", { name: archivedTalk.title, exact: false }).click();
  await call(page, 1, "/api/build?talk=past");
  await reply(page, 1, 200, archivedTalk);
  const dialog = page.getByRole("dialog", { name: archivedTalk.title });
  await dialog.getByText(transcript, { exact: true }).waitFor();
  await page.clock.runFor(4000);
  await call(page, 2, "/api/build?talk=past");
  await reply(page, 2, 500, { error: "Fixture outage" });
  await dialog.getByRole("alert").getByText("Fixture outage").waitFor();
  await dialog.getByText(transcript, { exact: true }).waitFor();
  await page.clock.runFor(4000);
  await call(page, 3, "/api/build?talk=past");
  await reply(page, 3, 401, "Raw denial", true);
  await denied(page);
  await pollingStopped(page, 4);
});

test("a denied Talk reply clears the transcript and draft", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByRole("button", { name: activeTalk.title, exact: false }).click();
  await page.getByRole("dialog").getByText(transcript, { exact: true }).waitFor();
  await page.getByRole("textbox", { name: "Message" }).fill("private submitted reply");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await call(page, 1, "/api/build", { action: "talk", talkId: activeTalk.id, text: "private submitted reply" });
  await reply(page, 1, 403, { error: "Raw denial" });
  await denied(page);
  await pollingStopped(page, 2);
});

test("a late new Talk success cannot reopen the sheet or refresh the workspace after denial", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByRole("button", { name: "Talk to DearBuild", exact: true }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("private submitted topic");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await call(page, 1, "/api/build", { action: "talk", text: "private submitted topic" });
  await page.clock.runFor(3000);
  await call(page, 2);
  await reply(page, 2, 403, { error: "Raw denial" });
  await denied(page);
  await reply(page, 1, 200, { ...activeTalk, id: "late", title: "late response" });
  await pollingStopped(page, 3);
  await denied(page);
});

test("denial opening a task conversation clears the workspace", async t => {
  const { page } = await open(t);
  await populate(page);
  const needsYou = page.locator("section").filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
  await needsYou.getByRole("button", { name: "Open conversation" }).click();
  await call(page, 1, "/api/build", { action: "talk-job", id: job.id });
  await reply(page, 1, 401, "Raw denial", true);
  await denied(page);
});

test("denial opening a second Playbook document clears the first document and workspace", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByText("Playbook: how the agents work").click();
  await page.getByRole("button", { name: docPaths[0], exact: true }).click();
  await call(page, 1, "/api/build?doc=one.md");
  await reply(page, 1, 200, { path: docPaths[0], text: "Private guidance body" });
  await page.getByText("Private guidance body", { exact: true }).waitFor();
  await page.getByRole("button", { name: docPaths[1], exact: true }).click();
  await call(page, 2, "/api/build?doc=two.md");
  await reply(page, 2, 403, { error: "Raw denial" });
  await denied(page);
});

test("denial opening a second review file clears task and file details", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByRole("button", { name: /New src\/one.ts/ }).click();
  await call(page, 1, "/api/build?job=job&file=src%2Fone.ts");
  await reply(page, 1, 200, { text: "Private file body" });
  await page.getByText("Private file body", { exact: true }).waitFor();
  await page.getByRole("button", { name: /New src\/two.ts/ }).click();
  await call(page, 2, "/api/build?job=job&file=src%2Ftwo.ts");
  await reply(page, 2, 401, "Raw denial", true);
  await denied(page);
});

test("Design denial removes the record action and does not refresh the route", async t => {
  const { page } = await open(t, { design: true });
  const record = page.getByRole("button", { name: "Record Form for this project" });
  await record.click();
  await call(page, 0, "/api/build", { action: "design-system", id: "form" });
  await reply(page, 0, 403, "Raw denial", true);
  await denied(page);
  assert.equal(await record.count(), 0);
  assert.equal(await page.getByRole("link", { name: "Design", exact: true }).getAttribute("aria-current"), "page");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.refreshes), 0);
});

const estioFeature = workspaceNode({
  id: "feature-original", revision: 3,
  spec: {
    name: "Import video", purpose: "Keep notes on duplicate URLs.", kind: "feature", app: "estio", product: "studio",
    naming: "owner", intent: "Keep notes", observed: "Fixture", journey: "Paste a URL",
    sourceRefs: [], sourceRevision: "r1", checks: [], coverage: "confirmed", freshness: "unknown",
    productIdentity: { version: 1, primaryArea: "Studio", confirmations: [{ revision: 3, at, actorId: "private-confirmer",
      previousName: "Private former name", aliases: ["Private alias"], priorKeys: ["area:private-key"] }] },
  },
});
const substoFeature: WorkspaceNode = {
  ...estioFeature, id: "feature-substo", revision: 9, spec: { ...estioFeature.spec, name: "Add source", app: "substo" },
};
const processNode: WorkspaceNode = {
  id: "op-a3666ce5-cd5d-4c64-bc59-5e1bd90745ca", revision: 6,
  spec: { name: "Refresh library", purpose: "Update saved sources on the schedule.", kind: "process", app: "both", product: "studio", primaryArea: "Studio" },
};
const inferredProcess: WorkspaceNode = {
  id: "file-cron-refresh", revision: 1,
  spec: { name: "Cron route", purpose: "Route from the inventory.", kind: "resource", app: "both", product: "studio", sourceRefs: ["app/api/cron/refresh-library/route.ts"] },
};
const unconfirmedFeature: WorkspaceNode = {
  id: "feature-legacy", revision: 4,
  spec: { name: "Legacy feature", purpose: "Old coverage mark.", kind: "feature", app: "estio", product: "studio", coverage: "confirmed" },
};
const binding = { id: estioFeature.id, revision: estioFeature.revision, app: "estio" } as const;
const emptyPlan = { runId: "", items: [], started: [], at, subject: binding };
const readyPlan = { ...emptyPlan, runId: "first-plan", items: [{
  title: "Keep duplicate notes", outcome: "Keep original notes", reason: "Preserve human input", scope: filePaths, acceptance: ["Notes stay"],
}] };
const readyTalk: Talk = { ...activeTalk, state: "idle", plan: readyPlan };
const proposed: Job = {
  ...job, id: "job-bound", key: "talk-active-abcdef01-0", state: "proposed", checkpoint: null,
  spec: { ...job.spec, title: "Bound task", nodeIds: [estioFeature.id] },
};
const genericJob = { ...proposed, id: "job-general", key: "free-job", spec: { ...proposed.spec, title: "General task", nodeIds: [] } };

function subjectSnapshot(changes: { nodes?: WorkspaceNode[]; jobs?: Job[]; talks?: Talk[]; pastTalks?: Talk[] } = {}) {
  return {
    ...snapshot,
    control: { ...snapshot.control, profiles: ["reviewer", "other"].map(id => ({
      id, model: id, enabled: true, taskTypes: ["review"], tools: ["git-read", "code-write"],
    })), worker: { ...snapshot.control.worker, lastSeenAt: new Date().toISOString() } },
    nodes: [estioFeature, substoFeature, processNode, inferredProcess, unconfirmedFeature], jobs: [], talks: [], pastTalks: [],
    ...changes,
  };
}

async function loadSubjects(page: Page, data = subjectSnapshot()) {
  await call(page, 0);
  await reply(page, 0, 200, data);
  await productRow(page, estioFeature.id).getByText(estioFeature.spec.name, { exact: true }).waitFor();
}

const productRow = (page: Page, id: string) => page.locator(`[id="item-${id}"]`);
const sheet = (page: Page) => page.getByRole("dialog");
const messageBox = (page: Page) => sheet(page).getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => sheet(page).getByRole("button", { name: "Send", exact: true });
const subjectBox = (page: Page) => sheet(page).getByRole("group", { name: "Product subject" });
const talkList = (page: Page) => page.getByRole("region", { name: "Talk to DearBuild" });

async function askProduct(page: Page, id: string, keyboard = false) {
  const row = productRow(page, id);
  const toggle = row.getByRole("button", { expanded: false }).first();
  if (await row.getByRole("button", { expanded: true }).count() === 0) {
    if (keyboard) await toggle.press("Enter");
    else await toggle.click();
  }
  const ask = row.getByRole("button", { name: "Ask or change something" });
  if (keyboard) await ask.press("Enter");
  else await ask.click();
}

async function startGeneralTalk(page: Page) {
  await page.getByRole("button", { name: "Talk to DearBuild", exact: true }).click();
  await sheet(page).waitFor();
}

async function closeTalk(page: Page) {
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
}

test("a confirmed feature uses the reviewed ID and revision through text edits, then replies without a subject", async t => {
  const { page } = await open(t);
  await loadSubjects(page, subjectSnapshot({ nodes: [estioFeature, substoFeature, {
    ...estioFeature, id: "feature-same-estio-name", revision: 20,
  }] }));
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  assert.equal(await productRow(page, substoFeature.id).count(), 0);
  await askProduct(page, estioFeature.id);
  await subjectBox(page).getByText("Import video · Estio", { exact: true }).waitFor();
  await subjectBox(page).getByText("Record feature-original · Revision 3", { exact: true }).waitFor();
  assert.doesNotMatch(await sheet(page).textContent() ?? "", /private-confirmer|Private former name|Private alias|area:private-key/);
  const text = 'About "Add source": Keep the original notes.';
  await messageBox(page).fill(text);
  await sheet(page).getByRole("combobox", { name: "Model for this conversation" }).selectOption("reviewer");
  await messageBox(page).press("Control+Enter");
  await call(page, 1, "/api/build", { action: "talk", text, profileId: "reviewer", subject: binding });
  const created = { ...readyTalk, title: "New bound Talk", plan: emptyPlan };
  await reply(page, 1, 200, created);
  await call(page, 2);
  await reply(page, 2, 200, subjectSnapshot({ talks: [created] }));
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  assert.equal(await sheet(page).getByRole("button", { name: /^Start/ }).count(), 0);
  assert.equal(await sheet(page).getByText(/^Plan ·/).count(), 0);
  await messageBox(page).fill("Please keep the original revision.");
  await sendButton(page).click();
  await call(page, 3, "/api/build", { action: "talk", talkId: created.id, text: "Please keep the original revision." });
});

test("a shared process honors the edition filter and uses its assigned ID despite a matching inferred name", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("substo");
  await askProduct(page, processNode.id);
  await subjectBox(page).getByText("Refresh library · Substo", { exact: true }).waitFor();
  assert.equal(await subjectBox(page).getByRole("combobox", { name: "Edition" }).inputValue(), "substo");
  await messageBox(page).fill("Check the refresh schedule.");
  await sendButton(page).click();
  await call(page, 1, "/api/build", { action: "talk", text: "Check the refresh schedule.",
    subject: { id: processNode.id, revision: 6, app: "substo" } });
});

test("a shared subject requires a keyboard edition choice on a phone and can be removed explicitly", async t => {
  const { page } = await open(t, { width: 390 });
  const name = "Long name " + "X".repeat(150);
  await loadSubjects(page, subjectSnapshot({ nodes: [estioFeature, { ...processNode, spec: { ...processNode.spec, name } }] }));
  await askProduct(page, processNode.id, true);
  const edition = subjectBox(page).getByRole("combobox", { name: "Edition" });
  await edition.waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === "SELECT");
  assert.equal(await edition.inputValue(), "");
  assert.equal(await sendButton(page).isDisabled(), true);
  await messageBox(page).fill("Private draft for the shared process.");
  await messageBox(page).press("Control+Enter");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 1);
  await edition.press("ArrowDown");
  assert.equal(await edition.inputValue(), "estio");
  await page.waitForFunction(() => document.querySelector("[role=dialog]")?.textContent?.includes("· Estio"));
  const bounds = await sheet(page).evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth, viewport: innerWidth }));
  assert.deepEqual(bounds, { width: bounds.width, scroll: bounds.width, viewport: 390 });
  await page.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Tab");
  assert.equal(await subjectBox(page).getByRole("button", { name: "Remove subject" }).evaluate(el => el === document.activeElement), true);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.getByRole("button", { name: "Close", exact: true }).evaluate(el => el === document.activeElement), true);
  await messageBox(page).press("Control+Enter");
  await call(page, 1, "/api/build", { action: "talk", text: "Private draft for the shared process.",
    subject: { id: processNode.id, revision: 6, app: "estio" } });
  await reply(page, 1, 503, { error: "Temporary outage" });
  await sheet(page).getByRole("alert").getByText("Temporary outage").waitFor();
  await closeTalk(page);
  const ask = productRow(page, processNode.id).getByRole("button", { name: "Ask or change something" });
  assert.equal(await ask.evaluate(el => el === document.activeElement), true);
  await ask.press("Enter");
  await messageBox(page).fill("Send the same text without a subject.");
  await subjectBox(page).getByRole("button", { name: "Remove subject" }).press("Enter");
  assert.equal(await subjectBox(page).count(), 0);
  assert.equal(await messageBox(page).inputValue(), "Send the same text without a subject.");
  assert.equal(await messageBox(page).evaluate(el => el === document.activeElement), true);
  await messageBox(page).press("Control+Enter");
  await call(page, 2, "/api/build", { action: "talk", text: "Send the same text without a subject." });
});

test("coverage, an inferred process and free text cannot attach a confirmed subject", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Done/ }).click();
  for (const [i, id] of [unconfirmedFeature.id, "process:refresh-library", null].entries()) {
    if (id) await askProduct(page, id);
    else await startGeneralTalk(page);
    assert.equal(await subjectBox(page).count(), 0);
    const text = "About Import video and Refresh library.";
    await messageBox(page).fill(text);
    await sendButton(page).click();
    await call(page, i + 1, "/api/build", { action: "talk", text });
    await reply(page, i + 1, 500, { error: "Temporary outage" });
    await sheet(page).getByRole("alert").getByText("Temporary outage").waitFor();
    assert.equal(await messageBox(page).inputValue(), text);
    await closeTalk(page);
  }
});

test("a temporary failure keeps the draft and binding and a subject conflict requires review and explicit reselection", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await askProduct(page, estioFeature.id);
  const draft = "Keep this draft through review.";
  await messageBox(page).fill(draft);
  await sheet(page).getByRole("combobox", { name: "Model for this conversation" }).selectOption("reviewer");
  const input = { action: "talk", text: draft, profileId: "reviewer", subject: binding };
  await sendButton(page).click();
  await call(page, 1, "/api/build", input);
  await reply(page, 1, 503, { error: "Unavailable for now" });
  await sheet(page).getByRole("alert").getByText("Unavailable for now").waitFor();
  assert.equal(await messageBox(page).inputValue(), draft);
  await sendButton(page).click();
  await call(page, 2, "/api/build", input);
  await reply(page, 2, 409, { error: subjectConflict });
  await subjectBox(page).getByRole("alert").waitFor();
  assert.equal(await messageBox(page).inputValue(), draft);
  assert.equal(await sendButton(page).isDisabled(), true);
  await messageBox(page).press("Control+Enter");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 3);
  await sheet(page).getByRole("button", { name: "Review in Product" }).click();
  await call(page, 3);
  const updated = { ...estioFeature, revision: 4, spec: { ...estioFeature.spec, name: "Import from a link" } };
  await reply(page, 3, 200, subjectSnapshot({ nodes: [updated, substoFeature, processNode] }));
  await page.getByRole("button", { name: "Return to draft" }).waitFor();
  await productRow(page, estioFeature.id).getByText(updated.spec.name, { exact: true }).waitFor();
  await call(page, 4, "/api/build/product-link", { hash: "#!subject/feature-original" });
  await reply(page, 4, 200, { kind: "subject", id: estioFeature.id, primaryArea: "Studio" });
  await productRow(page, estioFeature.id).getByRole("button", { expanded: true }).waitFor();
  await askProduct(page, estioFeature.id);
  await subjectBox(page).getByText("Import from a link · Estio", { exact: true }).waitFor();
  assert.equal(await messageBox(page).inputValue(), draft);
  await sendButton(page).click();
  await call(page, 5, "/api/build", { ...input, subject: { ...binding, revision: 4 } });
});

test("a newer snapshot shows a changed selection without updating the draft's name or revision", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await askProduct(page, estioFeature.id);
  await messageBox(page).fill("My original draft.");
  await page.clock.runFor(15000);
  await call(page, 1);
  await reply(page, 1, 200, subjectSnapshot({ nodes: [substoFeature] }));
  await subjectBox(page).getByRole("alert").waitFor();
  await subjectBox(page).getByText("Import video · Estio", { exact: true }).waitFor();
  await subjectBox(page).getByText("Record feature-original · Revision 3", { exact: true }).waitFor();
  assert.equal(await sendButton(page).isDisabled(), true);
  await sheet(page).getByRole("button", { name: "Review in Product" }).click();
  await call(page, 2);
  await reply(page, 2, 200, subjectSnapshot({ nodes: [substoFeature] }));
  await call(page, 3, "/api/build/product-link", { hash: "#!subject/feature-original" });
  await reply(page, 3, 200, { kind: "unknown" });
  await page.getByText("No matching Product record found.").waitFor();
  await page.getByRole("button", { name: "Return to draft" }).click();
  await subjectBox(page).getByRole("alert").waitFor();
  assert.equal(await messageBox(page).inputValue(), "My original draft.");
  assert.equal(await sendButton(page).isDisabled(), true);
});

test("old success and conflict responses leave the next selection alone, but an old denial clears it", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  for (const [index, status] of [200, 409, 403].entries()) {
    await askProduct(page, estioFeature.id);
    await messageBox(page).fill("Private earlier message.");
    await sendButton(page).click();
    await call(page, index + 1, "/api/build", { action: "talk", text: "Private earlier message.", subject: binding });
    await closeTalk(page);
    await askProduct(page, substoFeature.id);
    await messageBox(page).fill("Private later draft.");
    await reply(page, index + 1, status, status === 200 ? readyTalk : { error: subjectConflict });
    if (status === 403) {
      await denied(page);
      await pollingStopped(page, 4);
    } else {
      await subjectBox(page).getByText("Add source · Substo", { exact: true }).waitFor();
      assert.equal(await messageBox(page).inputValue(), "Private later draft.");
      assert.equal(await sheet(page).getByRole("alert").count(), 0);
      assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), index + 2);
      await closeTalk(page);
    }
  }
});

async function exposeBoundCard(page: Page) {
  const row = productRow(page, estioFeature.id);
  await row.getByRole("button", { name: /^Import video/ }).click();
  await row.getByRole("button", { name: /^Bound task/ }).click();
  return row;
}

test("a snapshot review flag hides plan Start and both bound card approvals while preserving ordinary controls", async t => {
  const { page } = await open(t);
  const regular = { ...readyTalk, id: "free", title: "General conversation", plan: { ...readyPlan, subject: undefined } };
  await loadSubjects(page, subjectSnapshot({ jobs: [proposed, genericJob], talks: [
    { ...readyTalk, plan: { ...readyPlan, subjectReview: true } }, regular,
  ] }));
  const row = await exposeBoundCard(page);
  assert.equal(await row.getByRole("button", { name: "Start", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 1);
  await talkList(page).getByRole("button", { name: new RegExp(readyTalk.title) }).click();
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  await sheet(page).getByRole("status").filter({ hasText: /^Review the current Product record/ }).waitFor();
  assert.equal(await sheet(page).getByRole("button", { name: "Start it" }).count(), 0);
  await closeTalk(page);
  await page.getByRole("button", { name: /General conversation/ }).click();
  await sheet(page).getByRole("button", { name: "Start it" }).click();
  await call(page, 1, "/api/build", { action: "talk-start", id: regular.id, runId: readyPlan.runId });
});

test("a late plan conflict retains the transcript and hides approvals on both card surfaces", async t => {
  const { page } = await open(t);
  await loadSubjects(page, subjectSnapshot({ jobs: [proposed], talks: [readyTalk] }));
  await exposeBoundCard(page);
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 2);
  await talkList(page).getByRole("button", { name: new RegExp(readyTalk.title) }).click();
  await sheet(page).getByRole("button", { name: "Start it" }).click();
  await call(page, 1, "/api/build", { action: "talk-start", id: readyTalk.id, runId: readyPlan.runId });
  await reply(page, 1, 409, { error: subjectConflict });
  await sheet(page).getByRole("button", { name: "Review in Product" }).waitFor();
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  assert.equal(await sheet(page).getByRole("button", { name: "Start it" }).count(), 0);
  await closeTalk(page);
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 0);
});

test("a late individual approval conflict also hides plan Start", async t => {
  const { page } = await open(t);
  await loadSubjects(page, subjectSnapshot({ jobs: [proposed], talks: [readyTalk] }));
  const row = await exposeBoundCard(page);
  await row.getByRole("button", { name: "Start", exact: true }).click();
  await call(page, 1, "/api/build", { action: "approve", id: proposed.id, revision: proposed.revision });
  await reply(page, 1, 409, { error: subjectConflict });
  await page.getByRole("alert").getByText(subjectConflict).waitFor();
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 0);
  await talkList(page).getByRole("button", { name: new RegExp(readyTalk.title) }).click();
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  assert.equal(await sheet(page).getByRole("button", { name: "Start it" }).count(), 0);
});

test("a newer archived detail flags review without losing its transcript to an older response", async t => {
  const { page } = await open(t);
  const archive = { ...archivedTalk, id: readyTalk.id, plan: readyPlan };
  await loadSubjects(page, subjectSnapshot({ jobs: [proposed], pastTalks: [archive] }));
  await exposeBoundCard(page);
  await page.getByRole("button", { name: "Past conversations · 1" }).click();
  await sheet(page).getByRole("button", { name: archive.title, exact: false }).click();
  await call(page, 1, "/api/build?talk=active");
  await page.clock.runFor(4000);
  await call(page, 2, "/api/build?talk=active");
  await reply(page, 2, 200, { ...archive, plan: { ...readyPlan, subjectReview: true } });
  await sheet(page).getByRole("button", { name: "Review in Product" }).waitFor();
  await reply(page, 1, 200, { ...archive, messages: [{ id: "old", role: "owner", text: "Older transcript" }] });
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  assert.equal(await sheet(page).getByText("Older transcript").count(), 0);
  await closeTalk(page);
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 0);
});

const linkApi = "/api/build/product-link";
const subjectResult = { kind: "subject", id: estioFeature.id, primaryArea: "Studio" };
const collisionJob = { ...proposed, id: estioFeature.id, spec: { ...proposed.spec, nodeIds: [processNode.id] } };
const taskResult = { kind: "job", id: collisionJob.id, state: collisionJob.state, title: collisionJob.spec.title };
const collision = subjectSnapshot({ jobs: [collisionJob], talks: [{ ...readyTalk, plan: { ...readyPlan, subjectReview: true } }] });
const resultBox = (page: Page) => page.locator('[role="status"][data-product-destination]');
const search = (page: Page) => page.getByRole("searchbox");
const rowButton = (page: Page, id: string) => productRow(page, id).locator(":scope > button");
const expanded = (page: Page) => page.locator('[id^="item-"] > button[aria-expanded=true]');
async function fragment(page: Page, hash: string, index: number, app?: string) {
  await page.evaluate(h => { location.hash = h; }, hash);
  await call(page, index, linkApi, app ? { hash, app } : { hash });
}
async function focused(page: Page) {
  await page.waitForFunction(() => document.activeElement?.hasAttribute("data-product-destination"));
  return page.evaluate(() => document.activeElement?.textContent);
}

test("Product links preserve encoded fragments on reload, select only the job owner, and handle Back", async t => {
  const hash = "#feature%2Doriginal";
  const { page, documents } = await open(t, { hash });
  for (let i = 0; i < 2; i++) {
    if (i) await page.reload();
    await loadSubjects(page, collision);
    await call(page, 1, linkApi, { hash });
    assert.equal(await expanded(page).count(), 0);
    await reply(page, 1, 200, taskResult);
    assert.match(await focused(page) ?? "", /Bound task/);
    const owner = productRow(page, processNode.id);
    await owner.getByText(collisionJob.spec.outcome, { exact: true }).waitFor();
    assert.equal(await owner.getByRole("button", { name: "Start" }).count(), 0);
    assert.equal(await rowButton(page, estioFeature.id).getAttribute("aria-expanded"), "false");
  }
  assert.equal(documents(), 2);
  await fragment(page, "#!subject/feature-original", 2);
  await reply(page, 2, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
  assert.equal(await rowButton(page, processNode.id).getAttribute("aria-expanded"), "false");
  await page.goBack();
  await call(page, 3, linkApi, { hash });
  await reply(page, 3, 200, taskResult);
  assert.match(await focused(page) ?? "", /Bound task/);
  await page.clock.fastForward(15000);
  await call(page, 4);
  await reply(page, 4, 200, collision);
  await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 5);
  assert.equal(await expanded(page).count(), 1);
});

test("Product links from Talk use distinct typed IDs for a job and a confirmed subject under review", async t => {
  const { page } = await open(t);
  await loadSubjects(page, collision);
  const talk = talkList(page).getByRole("button", { name: new RegExp(readyTalk.title) });
  await talk.press("Enter");
  await sheet(page).getByRole("button", { name: "Open in Product" }).press("Enter");
  await call(page, 1, linkApi, { hash: "#!job/feature-original" });
  await reply(page, 1, 200, taskResult);
  await sheet(page).waitFor({ state: "detached" });
  assert.match(await focused(page) ?? "", /Bound task/);
  await talk.press("Enter");
  await sheet(page).getByRole("button", { name: "Review in Product" }).press("Enter");
  await call(page, 2);
  await reply(page, 2, 200, collision);
  await call(page, 3, linkApi, { hash: "#!subject/feature-original" });
  await reply(page, 3, 200, subjectResult);
  await sheet(page).waitFor({ state: "detached" });
  assert.match(await focused(page) ?? "", /Import video/);
  assert.equal(await rowButton(page, processNode.id).getAttribute("aria-expanded"), "false");
  assert.equal(await page.evaluate(() => location.hash), "#!subject/feature-original");
});

test("Product links show an older job on a phone and recent dropped work only as inert plain text", async t => {
  const hash = "#feature-original";
  const { page } = await open(t, { width: 390, hash });
  await loadSubjects(page);
  await call(page, 1, linkApi, { hash });
  const title = "<button>Start</button> https://example.invalid/" + "x".repeat(900);
  await reply(page, 1, 200, { ...taskResult, title });
  assert.ok((await focused(page))?.includes(title));
  assert.match(await resultBox(page).innerText(), /feature-original · proposed · Read only/);
  assert.equal(await resultBox(page).locator("a,button").count(), 0);
  assert.equal(await expanded(page).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.clock.fastForward(15000);
  await call(page, 2);
  await reply(page, 2, 200, subjectSnapshot({ jobs: [{ ...collisionJob, state: "revoked" }] }));
  await resultBox(page).getByText(/workspace changed/).waitFor();
  await fragment(page, "#!job/feature-original", 3);
  await reply(page, 3, 200, { ...taskResult, state: "revoked" });
  assert.match(await focused(page) ?? "", /Dropped · Read only/);
  assert.equal(await resultBox(page).locator("a,button").count(), 0);
  assert.equal(await expanded(page).count(), 0);
  await fragment(page, "#job:old", 4);
  await reply(page, 4, 200, { ...taskResult, id: "job:old", state: "revoked" });
  assert.match(await focused(page) ?? "", /job:old · Dropped/);
});

test("Product links submit a former name explicitly, require an edition and attach only the current subject to Talk", async t => {
  const { page } = await open(t, { width: 390 });
  await loadSubjects(page);
  const alias = "Add   source";
  await search(page).pressSequentially(alias);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 1);
  await search(page).press("Enter");
  await call(page, 1, linkApi, { alias });
  await reply(page, 1, 200, { kind: "choose-app" });
  assert.match(await focused(page) ?? "", /Choose an app/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Estio");
  await page.keyboard.press("Enter");
  await call(page, 2, linkApi, { alias, app: "estio" });
  await reply(page, 2, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
  assert.equal(await search(page).inputValue(), "");
  assert.equal(await page.evaluate(() => location.hash), "#!subject/feature-original");
  assert.equal(await page.getByRole("combobox", { name: "App", exact: true }).inputValue(), "estio");
  await askProduct(page, estioFeature.id, true);
  await messageBox(page).fill("Keep my notes.");
  await messageBox(page).press("Control+Enter");
  await call(page, 3, "/api/build", { action: "talk", text: "Keep my notes.", subject: binding });
});

test("Product links stop for mismatched results, a split process, occupied prior keys and edition conflicts", async t => {
  const { page } = await open(t);
  const split: WorkspaceNode = { ...inferredProcess, id: "another-file",
    spec: { ...inferredProcess.spec, sourceRefs: ["lib/queue/refresh-library.ts"] } };
  const occupied = { ...genericJob, checkpoint: { story: { area: "Old", concept: "Story", updatedAt: at } } };
  await loadSubjects(page, subjectSnapshot({ nodes: [...subjectSnapshot().nodes, split], jobs: [collisionJob, occupied] }));
  const cases: [string, unknown][] = [
    ["#!job/feature-original", subjectResult],
    ["#!subject/feature-original", taskResult],
    ["#!subject/feature-substo", subjectResult],
    ["#feature-original", subjectResult],
    ["#!subject/feature-original", { ...subjectResult, primaryArea: "CRM" }],
    ["#area:old", subjectResult],
    ["#process:refresh-library", { ...subjectResult, id: processNode.id }],
    ["#!job/feature-original", { ...taskResult, id: "other" }],
    ["#feature-original", { ...taskResult, title: "Different" }],
    ["#!job/feature-original", { ...taskResult, state: "revoked" }],
    ["#!subject/feature-original", { kind: "display", id: estioFeature.id }],
    ["#feature-original", { kind: "display", id: unconfirmedFeature.id }],
    ["#area:missing", { kind: "review" }],
  ];
  let i = 0;
  for (const [hash, value] of cases) {
    await fragment(page, hash, ++i);
    await reply(page, i, 200, value);
    await resultBox(page).getByText(/needs review/).waitFor();
    assert.equal(await expanded(page).count(), 0, hash);
  }
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("substo");
  await fragment(page, "#!subject/feature-original", ++i, "substo");
  await reply(page, i, 200, subjectResult);
  await resultBox(page).getByText(/outside the current filters/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await fragment(page, "#feature-legacy", ++i, "substo");
  await reply(page, i, 200, { kind: "display", id: unconfirmedFeature.id });
  await resultBox(page).getByText(/outside the current filters/).waitFor();
  assert.equal(await expanded(page).count(), 0);
});

test("Product links handle malformed selectors, failed reads, explicit retry, and unknown typed jobs without local fallback", async t => {
  const { page } = await open(t, { hash: "#area%253Aold" });
  await loadSubjects(page);
  await call(page, 1, linkApi, { hash: "#area%253Aold" });
  await reply(page, 1, 400, { error: "Private invalid selector" });
  await resultBox(page).getByText(/Invalid Product link/).waitFor();
  await fragment(page, "#!job/feature-original", 2);
  await reply(page, 2, 200, { kind: "unknown" });
  await resultBox(page).getByText(/No matching Product/).waitFor();
  const hash = "#area%3Aold";
  await fragment(page, hash, 3);
  for (let i = 3; i <= 6; i++) {
    await call(page, i, linkApi, { hash });
    if (i === 3) await reply(page, i, 503, { error: "Private database error" });
    if (i === 4) await page.evaluate(() => window.dearBuildFixture.disconnect(4));
    if (i === 5) await reply(page, i, 200, "{", true);
    if (i === 6) await reply(page, i, 200, { ...subjectResult, private: "Extra field" });
    await resultBox(page).getByText(/temporarily unavailable/).waitFor();
    assert.equal(await expanded(page).count(), 0);
    assert.doesNotMatch(await resultBox(page).innerText(), /Private|Extra field/);
    await resultBox(page).getByRole("button", { name: "Retry link" }).press("Enter");
  }
  await call(page, 7, linkApi, { hash });
  await reply(page, 7, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
  await fragment(page, "#process:refresh-library", 8);
  await reply(page, 8, 200, { kind: "display", id: "process:refresh-library" });
  assert.match(await focused(page) ?? "", /Refresh library/);
  await askProduct(page, "process:refresh-library");
  await messageBox(page).waitFor();
  assert.equal(await subjectBox(page).count(), 0);
});

test("Product links cannot override a newer fragment, filter, search, manual selection or replacement snapshot", async t => {
  const { page } = await open(t);
  await loadSubjects(page, collision);
  await fragment(page, "#feature-original", 1);
  await fragment(page, "#!subject/feature-original", 2);
  await reply(page, 2, 200, subjectResult);
  await reply(page, 1, 200, taskResult);
  assert.match(await focused(page) ?? "", /Import video/);
  await fragment(page, "#!job/feature-original", 3);
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("substo");
  await reply(page, 3, 200, taskResult);
  await search(page).fill("Earlier name");
  await page.getByRole("button", { name: "Find former name" }).click();
  await call(page, 4, linkApi, { alias: "Earlier name", app: "substo" });
  await search(page).fill("Add source");
  await reply(page, 4, 200, { ...subjectResult, id: substoFeature.id });
  await page.clock.runFor(50);
  assert.equal(await search(page).inputValue(), "Add source");
  assert.equal(await expanded(page).count(), 0);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await fragment(page, "#feature-original", 5);
  await rowButton(page, substoFeature.id).press("Enter");
  await reply(page, 5, 200, taskResult);
  await page.clock.runFor(50);
  assert.match(await expanded(page).innerText(), /Add source/);
  await rowButton(page, substoFeature.id).press("Enter");
  await fragment(page, "#!subject/feature-original", 6);
  await page.clock.fastForward(15000);
  await call(page, 7);
  await page.clock.fastForward(15000);
  await call(page, 8);
  await reply(page, 8, 200, subjectSnapshot({ nodes: [substoFeature] }));
  await resultBox(page).getByText(/workspace changed/).waitFor();
  await reply(page, 7, 200, collision);
  await reply(page, 6, 200, subjectResult);
  await page.clock.runFor(50);
  assert.equal(await productRow(page, estioFeature.id).count(), 0);
  assert.equal(await expanded(page).count(), 0);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 9);
});

for (const status of [401, 403]) test(`Product links clear the whole workspace on an obsolete ${status} after a new selection`, async t => {
  const { page } = await open(t);
  await loadSubjects(page, collision);
  await fragment(page, "#feature-original", 1);
  await fragment(page, "#!job/feature-original", 2);
  await fragment(page, "#!subject/feature-original", 3);
  await reply(page, 3, 200, subjectResult);
  await focused(page);
  await askProduct(page, estioFeature.id);
  await messageBox(page).fill("private draft");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls[1].signal.aborted), false);
  await reply(page, 1, status, "Raw denial", true);
  await denied(page);
  await reply(page, 2, 200, taskResult);
  await pollingStopped(page, 4);
  await denied(page);
});

test("Product links in an empty workspace still resolve older work and require a compatible current record", async t => {
  const { page } = await open(t, { width: 390, hash: "#feature-original" });
  await call(page, 0);
  await reply(page, 0, 200, empty);
  await call(page, 1, linkApi, { hash: "#feature-original" });
  await reply(page, 1, 200, taskResult);
  assert.match(await focused(page) ?? "", /Bound task/);
  await page.getByText(/^Nothing here yet/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Start" }).count(), 0);
  await fragment(page, "#!subject/feature-original", 2);
  await reply(page, 2, 200, subjectResult);
  await resultBox(page).getByText(/needs review/).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});

test("Product links from The app distinguish confirmed subjects from display entries and refuse job fallback", async t => {
  const { page } = await open(t);
  const library: WorkspaceNode = { id: "file-library", revision: 1, spec: {
    kind: "page", name: "Library", section: "Studio", route: "/studio/library", app: "both",
    product: "studio", purpose: "Browse sources", sourceRefs: ["app/(main)/studio/library/page.tsx"],
  } };
  const features = [estioFeature, unconfirmedFeature];
  await call(page, 0);
  await reply(page, 0, 200, { ...subjectSnapshot({ nodes: [library, ...features] }),
    edges: features.map(f => ({ kind: "contains", fromId: library.id, toId: f.id })) });
  const app = page.getByRole("region", { name: "The app" });
  await app.getByRole("button", { name: /^Studio/ }).press("Enter");
  await app.getByRole("button", { name: /^Library/ }).press("Enter");
  const display = app.getByRole("button", { name: /^Legacy feature/ });
  await display.press("Enter");
  await call(page, 1, linkApi, { hash: "#feature-legacy" });
  await reply(page, 1, 200, { ...taskResult, id: "feature-legacy" });
  await resultBox(page).getByText(/needs review/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await display.press("Enter");
  await call(page, 2, linkApi, { hash: "#feature-legacy" });
  await reply(page, 2, 200, { kind: "display", id: "feature-legacy" });
  assert.match(await focused(page) ?? "", /Legacy feature/);
  await app.getByRole("button", { name: /^Import video/ }).press("Enter");
  await call(page, 3, linkApi, { hash: "#!subject/feature-original" });
  await reply(page, 3, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
});

test("Product links stop on changed ownership, even if the task title and state still match", async t => {
  const { page } = await open(t, { hash: "#feature-original" });
  await loadSubjects(page, collision);
  await call(page, 1, linkApi, { hash: "#feature-original" });
  await reply(page, 1, 200, taskResult);
  assert.match(await focused(page) ?? "", /Bound task/);
  await page.clock.fastForward(15000);
  await call(page, 2);
  await reply(page, 2, 200, subjectSnapshot({ jobs: [{ ...proposed, id: estioFeature.id }] }));
  await resultBox(page).getByText(/workspace changed/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await page.clock.fastForward(15000);
  await call(page, 3);
  await reply(page, 3, 200, collision);
  await page.clock.runFor(50);
  assert.equal(await expanded(page).count(), 0);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 4);
});

test("Product links from a task conversation use its execution ID even outside the snapshot", async t => {
  const { page } = await open(t);
  const execution = { ...activeTalk, state: "execution", plan: { ...emptyPlan, executionJobId: "job:old" } };
  await loadSubjects(page, subjectSnapshot({ talks: [execution] }));
  await talkList(page).getByRole("button", { name: new RegExp(activeTalk.title) }).click();
  await sheet(page).getByRole("button", { name: "Back to task" }).click();
  await call(page, 1, linkApi, { hash: "#!job/job:old" });
  await reply(page, 1, 200, { ...taskResult, id: "job:old" });
  await sheet(page).waitFor({ state: "detached" });
  assert.match(await focused(page) ?? "", /job:old · proposed · Read only/);
  assert.equal(await resultBox(page).locator("a,button").count(), 0);
});

test("Product links use the complete map before filters, including duplicate display keys and revoked task IDs", async t => {
  const { page } = await open(t);
  const duplicate: WorkspaceNode = {
    ...unconfirmedFeature, id: "process:refresh-library", spec: { ...unconfirmedFeature.spec, app: "substo" },
  };
  const dropped = { ...collisionJob, state: "revoked" };
  await loadSubjects(page, subjectSnapshot({ nodes: [estioFeature, inferredProcess, duplicate], jobs: [dropped] }));
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  await fragment(page, "#process:refresh-library", 1, "estio");
  await reply(page, 1, 200, { kind: "display", id: duplicate.id });
  await resultBox(page).getByText(/needs review/).waitFor();
  await fragment(page, "#feature-original", 2, "estio");
  await reply(page, 2, 200, subjectResult);
  await resultBox(page).getByText(/needs review/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await fragment(page, "#!subject/feature-original", 3, "estio");
  await reply(page, 3, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
});

test("Product links resubmit the same encoded key for a chosen app and wait for an explicit filter reset", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Ideas/ }).click();
  const hash = "#area%3Aold";
  await fragment(page, hash, 1);
  await reply(page, 1, 200, { kind: "choose-app" });
  await resultBox(page).getByText(/Choose an app/).waitFor();
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  await call(page, 2, linkApi, { hash, app: "estio" });
  await reply(page, 2, 200, subjectResult);
  await resultBox(page).getByText(/outside the current filters/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await resultBox(page).getByRole("button", { name: "Clear filters and retry" }).press("Enter");
  await call(page, 3, linkApi, { hash });
  await reply(page, 3, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
  await page.goBack();
  await expanded(page).waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => location.hash), "");
});
