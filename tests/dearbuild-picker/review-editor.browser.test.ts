import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import loadConfig from "tailwindcss/loadConfig";
import type {} from "./review-editor.test.fixture";

const fixtureUrl = "https://review.fixture.invalid/studio/library?ref=PRIVATE_QUERY";
const recordedAt = "2026-12-19T13:00:00.001Z";
let browser: Browser;
let html: string;

before(async () => {
  const [bundle, tokens, form, globals] = await Promise.all([
    build({
      entryPoints: ["tests/dearbuild-picker/review-editor.test.fixture.tsx"],
      bundle: true, write: false, jsx: "automatic", platform: "browser",
      define: { "process.env.NODE_ENV": JSON.stringify("production"), "process.env": "{}" },
    }),
    readFile("components/form/tokens.css", "utf8"),
    readFile("components/form/form.css", "utf8"),
    readFile("app/globals.css", "utf8"),
  ]);
  const config = loadConfig(resolve("tailwind.config.ts"));
  config.content = ["components/dearbuild/*.tsx", "components/form/*.tsx", "components/ui/dialog.tsx"];
  const { css } = await postcss([tailwindcss(config)]).process(globals, { from: "app/globals.css" });
  html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>${tokens}${css}${form}</style></head>
    <body><main id="fixture"></main><script>${bundle.outputFiles[0].text}</script></body></html>`;
  browser = await chromium.launch({ channel: "chrome", args: [
    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server",
  ] });
});
after(async () => browser?.close());

async function open(t: TestContext, width = 1280, height = 844) {
  const context = await browser.newContext({
    viewport: { width, height }, offline: true, serviceWorkers: "block", reducedMotion: "reduce",
    isMobile: width <= 390, hasTouch: width <= 390,
  });
  const requests: string[] = [];
  const errors: string[] = [];
  const page = await context.newPage();
  page.setDefaultTimeout(3000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => errors.push(message.text()));
  context.on("request", request => requests.push(`${request.method()} ${request.url()}`));
  await context.route("**/*", route => {
    const request = route.request();
    return request.method() === "GET" && request.resourceType() === "document" && request.url() === fixtureUrl
      ? route.fulfill({ contentType: "text/html", body: html, headers: {
        "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'",
      } })
      : route.abort();
  });
  t.after(async () => {
    try {
      assert.deepEqual(await page.evaluate(async () => ({
        online: navigator.onLine, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie,
        windowName: window.name, databases: await indexedDB.databases(), caches: await window.caches.keys(),
      })), { online: false, local: 0, session: 0, cookie: "", windowName: "", databases: [], caches: [] });
      assert.deepEqual(errors, []);
      assert.deepEqual(requests, [`GET ${fixtureUrl}`]);
    } finally { await context.close(); }
  });
  await page.goto(fixtureUrl + "#PRIVATE_FRAGMENT");
  return page;
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Library comment" });
const comment = (page: Page) => page.getByRole("textbox", { name: "Comment", exact: true });
const goal = (page: Page) => page.getByRole("textbox", { name: "Goal (optional)", exact: true });
const state = (page: Page) => page.evaluate(() => window.reviewEditor.snapshot());
const status = (page: Page, message: string) => dialog(page).getByRole("status").filter({ hasText: message }).waitFor();
const start = (page: Page, ...args: Parameters<Window["reviewEditor"]["start"]>) =>
  page.evaluate(args => window.reviewEditor.start(...args), args);
const change = (page: Page, target: Parameters<Window["reviewEditor"]["change"]>[0]) =>
  page.evaluate(target => window.reviewEditor.change(target), target);
const active = (page: Page) => page.evaluate(() => {
  const element = document.activeElement;
  return element?.getAttribute("aria-label") || element?.getAttribute("aria-labelledby") || element?.textContent;
});

const moveToEnd = (field: Locator) => field.evaluate((input: HTMLTextAreaElement) => {
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
});

async function answer(page: Page, index = 0) {
  const { attempts } = await state(page);
  const eventId = attempts[index].eventId;
  await page.evaluate(({ index, eventId, recordedAt }) => {
    window.reviewEditor.resolve(index, { eventId, recordedAt });
  }, { index, eventId, recordedAt });
  return { eventId, recordedAt };
}

test("Form dialog centers on desktop, traps Tab, and returns focus on Escape and Cancel", async t => {
  const page = await open(t);
  const launcher = button(page, "Leave a comment");
  await launcher.focus();
  await page.keyboard.press("Enter");
  await dialog(page).waitFor();
  assert.equal(await dialog(page).getAttribute("class"), "fm-dialog");
  assert.match((await dialog(page).textContent())!, /Add source in the Library header/);
  const box = (await dialog(page).boundingBox())!;
  assert.ok(box.width > 500 && Math.abs(box.x + box.width / 2 - 640) < 2);

  const commentLabel = await comment(page).getAttribute("aria-labelledby");
  assert.equal(await active(page), commentLabel);
  assert.notEqual(await comment(page).evaluate(field => getComputedStyle(field).outlineStyle), "none");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await active(page), "Close");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await active(page), "Save comment");
  await page.keyboard.press("Tab");
  assert.equal(await active(page), "Close");
  await page.keyboard.press("Tab");
  assert.equal(await active(page), commentLabel);
  await page.keyboard.type("Draft");
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.textContent === "Leave a comment");

  await launcher.press("Space");
  assert.equal(await comment(page).inputValue(), "");
  await button(page, "Cancel").click();
  await dialog(page).waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.textContent === "Leave a comment");
  assert.deepEqual(await state(page), { attempts: [], receipts: [], exits: 2, reattachments: [] });
});

test("narrow Form sheet shows the region and submits only local metadata and original multiline text", async t => {
  const page = await open(t, 390, 430);
  await start(page, "region");
  const box = (await dialog(page).boundingBox())!;
  assert.ok(Math.abs(box.y + box.height - 430) < 2);
  assert.ok(box.x >= 0 && box.x + box.width <= 390);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.equal(await dialog(page).evaluate(node => node.closest(".form-scope")?.classList.contains("form-dark")), true);
  assert.match((await dialog(page).textContent())!, /Selected area in the Library/);
  assert.doesNotMatch((await dialog(page).textContent())!, /library-root-v1|PRIVATE_|Private fixture/);

  await page.keyboard.insertText(" Keep e\u0301");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("on this line  ");
  assert.equal(await comment(page).inputValue(), " Keep e\u0301\non this line  ");
  assert.equal((await state(page)).attempts.length, 0);
  await goal(page).focus();
  await page.keyboard.insertText(" Keep this ");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("goal 🙂 ");
  await button(page, "Save comment").click();

  const { attempts } = await state(page);
  const { eventId, body, frozen } = attempts[0];
  assert.ok(frozen);
  assert.deepEqual(JSON.parse(body), {
    eventId, comment: " Keep e\u0301\non this line  ", goal: " Keep this \ngoal 🙂 ",
    selection: { kind: "region", routeTemplate: "/studio/library", viewportClass: "wide", frame: "library-root-v1",
      bounds: { left: 20, top: 30, right: 250, bottom: 500 } },
  });
  const receipt = await answer(page);
  await status(page, "Comment saved.");
  assert.deepEqual((await state(page)).receipts, [receipt]);
  assert.equal(await comment(page).count(), 0);
});

test("each field enforces 4,000 UTF-16 units without shortening typed or restored input", async t => {
  const page = await open(t);
  const exact = "🙂".repeat(2000);
  const restored = " e\u0301\r\n" + "x".repeat(3995) + " ";
  await start(page, "page", { comment: restored, goal: exact });
  assert.match((await dialog(page).textContent())!, /Library page/);
  assert.equal(await comment(page).inputValue(), restored.replace("\r\n", "\n"));
  assert.equal(await goal(page).inputValue(), exact);
  assert.match((await dialog(page).textContent())!, /4,001 \/ 4,000 characters/);
  await button(page, "Save comment").click();
  assert.equal(await active(page), await comment(page).getAttribute("aria-labelledby"));
  assert.equal((await state(page)).attempts.length, 0);

  await moveToEnd(comment(page));
  await comment(page).press("Backspace");
  assert.equal(await comment(page).getAttribute("aria-invalid"), null);
  await moveToEnd(goal(page));
  await page.keyboard.insertText("!");
  assert.equal(await goal(page).inputValue(), exact + "!");
  await button(page, "Save comment").click();
  assert.equal(await active(page), await goal(page).getAttribute("aria-labelledby"));
  assert.equal(await goal(page).getAttribute("aria-invalid"), "true");
  assert.equal((await state(page)).attempts.length, 0);

  await moveToEnd(goal(page));
  await goal(page).press("Backspace");
  await button(page, "Save comment").click();
  const attempt = (await state(page)).attempts[0];
  assert.deepEqual(JSON.parse(attempt.body), {
    eventId: attempt.eventId, comment: restored.slice(0, -1), goal: exact,
    selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" },
  });
});

test("empty, blank and invalid text is recoverable and a CRLF paste keeps its original characters", async t => {
  const page = await open(t);
  await start(page, "search", { comment: "", goal: "\uD800" });
  assert.match((await dialog(page).textContent())!, /Library search button/);
  await button(page, "Save comment").click();
  assert.match((await dialog(page).textContent())!, /Enter a comment/);
  assert.match((await dialog(page).textContent())!, /Remove unsupported characters/);
  assert.equal((await state(page)).attempts.length, 0);
  await goal(page).fill("   ");
  assert.match((await dialog(page).textContent())!, /Enter a goal or clear this field/);
  await goal(page).fill("");

  const pasted = "  First\r\nSecond\rThird  ";
  const defaultAction = await page.evaluate(
    value => window.reviewEditor.paste("textarea[aria-required=true]", value), pasted,
  );
  assert.equal(defaultAction, false);
  assert.equal(await comment(page).inputValue(), "  First\nSecond\nThird  ");
  await button(page, "Save comment").click();
  const attempt = (await state(page)).attempts[0];
  assert.deepEqual(JSON.parse(attempt.body), {
    eventId: attempt.eventId, comment: pasted, selection: {
      kind: "element", placement: {
        key: "studio.library.search", version: 1, routeTemplate: "/studio/library", viewportClass: "wide",
        position: { x: 0.123, y: 0.75 },
      },
    },
  });
});

test("inserting identical lines preserves the original line endings at their original positions", async t => {
  const page = await open(t);
  await start(page, "page", { comment: "A\r\nA\n", goal: "" });
  await comment(page).evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(0, 0));
  await page.keyboard.insertText("A\n");
  assert.equal(await comment(page).inputValue(), "A\nA\nA\n");
  await button(page, "Save comment").click();
  assert.equal(JSON.parse((await state(page)).attempts[0].body).comment, "A\nA\r\nA\n");
});

test("one busy save, neutral failures, explicit byte-for-byte retries and a matching receipt", async t => {
  const page = await open(t);
  await start(page, "empty", { comment: "  Keep <original>\r\n🙂 ", goal: "My goal " });
  assert.match((await dialog(page).textContent())!, /Add first source in the empty Library/);
  await comment(page).evaluate((field: HTMLTextAreaElement) => {
    field.form!.requestSubmit();
    field.form!.requestSubmit();
  });
  await status(page, "Saving comment");
  assert.equal((await state(page)).attempts.length, 1);
  assert.equal(await comment(page).getAttribute("readonly"), "");
  assert.equal(await button(page, "Cancel").isDisabled(), true);
  await page.keyboard.press("Escape");
  assert.equal(await dialog(page).count(), 1);
  assert.equal((await state(page)).exits, 0);

  for (const [index, response] of [
    [0, "reject"], [1, { eventId: "different", recordedAt }],
    [2, { recordedAt: "2026-02-31T13:00:00.001Z" }],
    [3, { recordedAt, detail: "Private transport diagnostics" }],
  ] as const) {
    await page.evaluate(({ index, response }) => {
      const fixture = window.reviewEditor;
      if (response === "reject") fixture.reject(index);
      else fixture.resolve(index, { eventId: fixture.snapshot().attempts[0].eventId, ...response });
    }, { index, response });
    await status(page, "Could not confirm the save.");
    assert.doesNotMatch((await dialog(page).textContent())!, /Private transport diagnostics/);
    const before = await state(page);
    assert.equal(before.attempts.length, index + 1);
    assert.deepEqual(before.receipts, []);
    assert.ok(before.attempts.every(attempt => attempt.frozen && !attempt.aborted &&
      attempt.eventId === before.attempts[0].eventId && attempt.body === before.attempts[0].body));
    await button(page, "Try again").press("Enter");
    await status(page, "Saving comment");
  }

  const receipt = await answer(page, 4);
  await status(page, "Comment saved.");
  assert.deepEqual((await state(page)).receipts, [receipt]);
  assert.equal(await comment(page).count(), 0);
  assert.equal(await goal(page).count(), 0);
  assert.equal((await state(page)).attempts[4].body, (await state(page)).attempts[0].body);
  await button(page, "Done").click();
  await dialog(page).waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.textContent === "Leave a comment");
});

test("withdrawing a target preserves the draft and returning the same target still requires explicit reattachment", async t => {
  const page = await open(t);
  const draft = { comment: "  Keep this\r\n 🙂 ", goal: "Same goal\r" };
  await start(page, "region", draft);
  await change(page, null);
  await status(page, "The selection changed.");
  await change(page, "original");
  assert.equal(await button(page, "Save comment").count(), 0);
  assert.match((await dialog(page).textContent())!, /Selected area in the Library/);
  assert.equal(await comment(page).inputValue(), "  Keep this\n 🙂 ");
  assert.equal(await goal(page).inputValue(), "Same goal\n");
  assert.deepEqual((await state(page)).attempts, []);

  await button(page, "Choose a target").press("Enter");
  await dialog(page).waitFor({ state: "hidden" });
  const { reattachments } = await state(page);
  assert.deepEqual(reattachments, [draft]);
  await start(page, "header", reattachments[0]);
  await button(page, "Save comment").click();
  const { attempts } = await state(page);
  const submitted = JSON.parse(attempts[0].body);
  assert.equal(submitted.comment, draft.comment);
  assert.equal(submitted.goal, draft.goal);
  assert.equal(submitted.selection.placement.key, "studio.library.add-source");
});

test("an invalid target exposes no injected label and never submits", async t => {
  const page = await open(t);
  const draft = { comment: "Keep my comment", goal: "" };
  await start(page, "invalid", draft);
  assert.match((await dialog(page).textContent())!, /Selection unavailable/);
  assert.doesNotMatch((await dialog(page).textContent())!, /Private injected title/);
  await comment(page).evaluate((field: HTMLTextAreaElement) => field.form!.requestSubmit());
  assert.deepEqual((await state(page)).attempts, []);
  await button(page, "Choose a target").click();
  assert.deepEqual((await state(page)).reattachments, [draft]);
});

test("a target replacement during a save aborts the attempt and ignores a delayed valid receipt", async t => {
  const page = await open(t);
  await start(page, "empty", { comment: "Pending comment", goal: "Pending goal" });
  await button(page, "Save comment").click();
  await change(page, "page");
  await status(page, "The selection changed.");
  const { attempts } = await state(page);
  assert.ok(attempts[0].aborted);
  await answer(page);
  await change(page, "original");
  assert.deepEqual((await state(page)).receipts, []);
  assert.equal(await comment(page).inputValue(), "Pending comment");
  assert.equal(await goal(page).inputValue(), "Pending goal");
  assert.equal(await button(page, "Try again").count(), 0);
  assert.equal(await button(page, "Choose a target").count(), 0);
  assert.equal((await state(page)).attempts.length, 1);
  await button(page, "Cancel").click();
  await dialog(page).waitFor({ state: "hidden" });
});

test("host access loss aborts a pending save, clears editor state and ignores late replies", async t => {
  const page = await open(t);
  await start(page, "page", { comment: "Private draft", goal: "Private goal" });
  await button(page, "Save comment").click();
  await page.evaluate(() => window.reviewEditor.revoke());
  await dialog(page).waitFor({ state: "hidden" });
  assert.ok((await state(page)).attempts[0].aborted);
  await answer(page);
  assert.equal(await page.locator("textarea").count(), 0);
  assert.doesNotMatch(await page.locator("body").innerText(), /Private draft|Private goal/);
  assert.deepEqual((await state(page)).receipts, []);
  assert.equal((await state(page)).exits, 0);
  await start(page, "page", { comment: "Revoked draft", goal: "" });
  assert.equal(await dialog(page).count(), 0);
  await page.evaluate(() => window.reviewEditor.renew());
  await start(page, "page");
  assert.equal(await comment(page).inputValue(), "");
  assert.equal(await goal(page).inputValue(), "");
  assert.equal(await button(page, "Try again").count(), 0);
});

test("unmount also aborts an attempt and suppresses its result in a new editor", async t => {
  const page = await open(t);
  await start(page, "search", { comment: "First draft", goal: "" });
  await button(page, "Save comment").click();
  await page.evaluate(() => window.reviewEditor.unmount());
  await dialog(page).waitFor({ state: "hidden" });
  await start(page, "page", { comment: "Second draft", goal: "" });
  await answer(page);
  const snapshot = await state(page);
  assert.equal(snapshot.attempts.length, 1);
  assert.equal(snapshot.attempts[0].aborted, true);
  assert.deepEqual(snapshot.receipts, []);
  assert.equal(await comment(page).inputValue(), "Second draft");
});
