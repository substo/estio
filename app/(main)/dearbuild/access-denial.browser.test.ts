import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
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

async function open(t: TestContext, { width = 1440, design = false } = {}) {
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
  await page.goto(origin + (design ? "/dearbuild/design" : "/dearbuild"));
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
