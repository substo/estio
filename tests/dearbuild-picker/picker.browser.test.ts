import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test, type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import type { ReviewNote } from "./picker.test.prototype";
import type {} from "./library.test.fixture";

const directory = "tests/dearbuild-picker";
const url = "https://picker.fixture.invalid/studio/library?ref=DECOY_URL_TOKEN#DECOY_FRAGMENT";
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
const noteText = "Keep the original notes.\n<em>Check duplicates</em>";
const goalText = "Preserve human notes.";
const untouched = { add: 0, similar: 0, input: 0, submit: 0, pointer: 0, touch: 0 };
const primaryKey = "studio.library.add-source";
let browser: Browser | undefined;
let html: string;

const bundle = (file: string, format: "iife" | "esm") => build({
  entryPoints: [`${directory}/${file}`],
  bundle: true, minify: true, write: false, format, platform: "browser",
});

before(async () => {
  const [fixture, { outputFiles: [script] }, styles] = await Promise.all([
    readFile(`${directory}/library.test.fixture.html`, "utf8"),
    bundle("library.test.fixture.ts", "iife"),
    readFile(`${directory}/picker.test.styles.css`, "utf8"),
  ]);
  html = fixture.replace("</head>", () => `<style>${styles}</style></head>`)
    .replace("</body>", () => `<script>${script.text}</script></body>`);
  browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

async function open(t: TestContext, width = 1280, touch = false) {
  assert.ok(browser);
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    isMobile: touch,
    hasTouch: touch,
    offline: true,
    serviceWorkers: "block",
  });
  const requests: string[] = [];
  const errors: string[] = [];
  let documents = 1;
  const page = await context.newPage();
  page.setDefaultTimeout(3000);
  page.on("pageerror", error => errors.push(error.message));
  context.on("request", request => requests.push(`${request.method()} ${request.url().split("#")[0]}`));
  await context.route("**/*", route => {
    const request = route.request();
    if (request.url() === url.split("#")[0] && request.method() === "GET" && request.resourceType() === "document") {
      return route.fulfill({ contentType: "text/html", headers: { "content-security-policy": csp }, body: html });
    }
    return route.abort();
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, Array(documents).fill(`GET ${url.split("#")[0]}`));
  });
  await page.goto(url);
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  return {
    page,
    async reload() {
      documents++;
      await page.reload();
    },
  };
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const review = (page: Page) => page.getByRole("region", { name: "Review" });
const status = (page: Page) => review(page).getByRole("status");
const editor = (page: Page) => page.getByRole("form", { name: "Review note" });
const comment = (page: Page) => editor(page).getByLabel("Comment");
const draft = (page: Page) => page.getByRole("group", { name: "Draft note" });
const start = (page: Page) => button(page, "Enter Review mode");
const reattach = (page: Page) => button(page, "Reattach note");
const search = (page: Page) => page.getByRole("textbox", { name: "Find sources" });
const pin = (page: Page) => page.locator(".review-pin");
const actions = (page: Page) => page.evaluate(() => window.pickerFixture.actions);
const readNote = (page: Page) => page.evaluate(() => window.pickerFixture.result());
const focused = (locator: ReturnType<typeof button>) => locator.evaluate(element => element === document.activeElement);

async function iconPoint(page: Page) {
  const icon = page.locator(".library-actions button").first().locator(".icon span");
  const box = await icon.boundingBox();
  assert.ok(box);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function save(page: Page, goal?: string) {
  await comment(page).fill(noteText);
  if (goal) await page.getByLabel("Goal (optional)").fill(goal);
  await button(page, "Keep note").press("Enter");
  const note = await readNote(page);
  assert.ok(note);
  return note;
}

async function checkPin(page: Page, note: ReviewNote, name: string) {
  const target = await button(page, name).boundingBox();
  assert.ok(target);
  const marker = await pin(page).boundingBox();
  assert.ok(marker);
  assert.ok(Math.abs(marker.x + marker.width / 2 - target.x - target.width * note.anchor.position.x) < 1);
  assert.ok(Math.abs(marker.y + marker.height / 2 - target.y - target.height * note.anchor.position.y) < 1);
}

test("normal Library actions work before Review mode and after Escape", async t => {
  const { page } = await open(t);
  const add = button(page, "Add source");
  assert.equal(await pin(page).isVisible(), false);
  assert.equal(await editor(page).isVisible(), false);
  assert.equal(await page.getByRole("group", { name: "Review targets" }).count(), 0);
  await add.click();
  await button(page, "Add example source").press("Enter");
  await search(page).fill("Updated fixture search");
  await search(page).press("Enter");
  assert.deepEqual(await actions(page), { ...untouched, add: 1, similar: 1, input: 1, submit: 1, pointer: 1 });

  await start(page).press("Enter");
  assert.equal(await focused(button(page, "Select Add source")), true);
  await page.keyboard.press("Escape");
  assert.equal(await focused(start(page)), true);
  assert.equal(await pin(page).isVisible(), false);
  assert.equal(await readNote(page), undefined);
  await add.press("Space");
  assert.equal((await actions(page)).add, 2);

  await start(page).press("Enter");
  await page.keyboard.press("Enter");
  await comment(page).fill("Discard this draft");
  await page.keyboard.press("Escape");
  assert.equal(await focused(start(page)), true);
  assert.equal(await editor(page).isVisible(), false);
  assert.equal(await readNote(page), undefined);
  assert.equal(await search(page).inputValue(), "Updated fixture search");
});

test("clicking the nested icon makes a private relative anchor that survives resize, rerender, reload and rename", async t => {
  const { page, reload } = await open(t);
  const { x, y } = await iconPoint(page);
  const field = await search(page).boundingBox();
  assert.ok(field);
  await start(page).click();
  await page.mouse.click(field.x + 10, field.y + 10);
  await page.keyboard.insertText("Ignored fixture keystrokes");
  assert.equal(await editor(page).isVisible(), false);
  await page.mouse.click(x, y);
  assert.equal(await focused(comment(page)), true);
  assert.deepEqual(await actions(page), untouched);
  const note = await save(page, goalText);
  assert.deepEqual(note, {
    anchor: {
      key: primaryKey, version: 1, routeTemplate: "/studio/library", viewportClass: "wide", position: note.anchor.position,
    },
    comment: noteText, goal: goalText,
  });
  assert.ok(note.anchor.position.x > 0 && note.anchor.position.x < 0.4);
  assert.equal(await search(page).inputValue(), "DECOY_FORM_VALUE");
  assert.equal(await draft(page).textContent(), `${noteText}\nGoal: ${goalText}`);
  assert.equal(await draft(page).locator("em").count(), 0);
  assert.doesNotMatch(JSON.stringify(note), /DECOY|Add source|https:|<span/);
  await checkPin(page, note, "Add source");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => {
    const marker = document.querySelector(".review-pin")!.getBoundingClientRect();
    const target = document.querySelector(".library-actions button")!.getBoundingClientRect();
    const { position } = window.pickerFixture.result()!.anchor;
    return Math.abs(marker.x + marker.width / 2 - target.x - target.width * position.x) < 1;
  });
  await checkPin(page, note, "Add source");
  const old = await button(page, "Add source").elementHandle();
  await page.evaluate(() => window.pickerFixture.render("original"));
  assert.equal(await old?.evaluate(element => element.isConnected), false);
  await checkPin(page, note, "Add source");
  await reload();
  assert.equal(await readNote(page), undefined);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  await page.evaluate(value => window.pickerFixture.restore(value), JSON.parse(JSON.stringify(note)) as ReviewNote);
  await checkPin(page, note, "Add source");
  await page.evaluate(() => window.pickerFixture.render("renamed"));
  assert.equal(await status(page).textContent(), "Note attached.");
  assert.deepEqual(await readNote(page), note);
  await checkPin(page, note, "Import video");
});

test("keyboard users can reach and select a control, then leave Review mode at 390 px", async t => {
  const { page } = await open(t, 390);
  for (let index = 0; index < 4; index++) await page.keyboard.press("Tab");
  assert.equal(await focused(start(page)), true);
  await page.keyboard.press("Enter");
  const add = button(page, "Select Add source");
  assert.equal(await focused(add), true);
  assert.deepEqual(await add.evaluate(element => {
    const style = getComputedStyle(element);
    return [style.outlineWidth, style.outlineStyle];
  }), ["2px", "solid"]);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await focused(button(page, "Cancel review")), true);
  await page.keyboard.press("Tab");
  assert.equal(await focused(add), true);
  await page.keyboard.press("Tab");
  assert.equal(await focused(button(page, "Select Add example source")), true);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  assert.equal(await focused(comment(page)), true);
  await page.keyboard.insertText("   ");
  await page.keyboard.press("Tab");
  assert.equal(await focused(page.getByLabel("Goal (optional)")), true);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(await status(page).textContent(), "Enter a comment.");
  assert.equal(await focused(comment(page)), true);
  assert.equal(await readNote(page), undefined);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("Keyboard note");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.deepEqual(await readNote(page), {
    anchor: { key: primaryKey, version: 1, routeTemplate: "/studio/library", viewportClass: "narrow",
      position: { x: 0.5, y: 0.5 } },
    comment: "Keyboard note",
  });
  assert.equal(await focused(start(page)), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.deepEqual(await actions(page), untouched);
});

test("emulated phone taps select the nested icon and suppress Library actions", async t => {
  const { page } = await open(t, 390, true);
  await start(page).tap();
  const field = await page.locator("#library input").boundingBox();
  assert.ok(field);
  await page.touchscreen.tap(field.x + 10, field.y + 10);
  const { x, y } = await iconPoint(page);
  await page.touchscreen.tap(x, y);
  assert.equal(await focused(comment(page)), true);
  const note = await save(page);
  assert.equal(note.anchor.key, primaryKey);
  assert.equal(note.anchor.viewportClass, "narrow");
  assert.ok(note.anchor.position.x > 0 && note.anchor.position.x < 0.4);
  await checkPin(page, note, "Add source");
  assert.deepEqual(await actions(page), untouched);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await button(page, "Add source").tap();
  assert.deepEqual(await actions(page), { ...untouched, add: 1, pointer: 1, touch: 1 });
});

test("missing, stale, duplicate or wrong-route anchors need an explicit reattachment", async t => {
  const { page } = await open(t);
  await start(page).press("Enter");
  await page.keyboard.press("Enter");
  const note = await save(page, goalText);
  for (const scenario of ["missing", "stale", "duplicate", "wrong-route"] as const) {
    await page.evaluate(({ scenario, note }) => {
      window.pickerFixture.render(scenario);
      window.pickerFixture.restore(note);
    }, { scenario, note });
    assert.equal(await status(page).textContent(), "Target unavailable. Reattach this note.", scenario);
    assert.equal(await pin(page).isVisible(), false, scenario);
    assert.deepEqual(await readNote(page), note, scenario);
    if (scenario === "missing") assert.equal(await button(page, "Add source").isVisible(), true);
    if (scenario === "duplicate") {
      await reattach(page).press("Enter");
      assert.equal(await status(page).textContent(), "Review mode. No controls to select.");
      assert.equal(await focused(button(page, "Cancel review")), true);
      await page.keyboard.press("Escape");
      assert.equal(await focused(reattach(page)), true);
    }
    await page.evaluate(() => window.pickerFixture.render("original"));
    assert.equal(await pin(page).isVisible(), false, scenario);
    assert.equal(await reattach(page).isVisible(), true, scenario);
  }
  await reattach(page).press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(await comment(page).inputValue(), noteText);
  assert.equal(await page.getByLabel("Goal (optional)").inputValue(), goalText);
  await button(page, "Keep note").press("Enter");
  const reattached = await readNote(page);
  assert.ok(reattached);
  assert.deepEqual(reattached, { ...note, anchor: { ...note.anchor, key: "studio.library.add-example" } });
  assert.equal(await focused(start(page)), true);
  await checkPin(page, reattached, "Add example source");
});

test("empty Library retains its controls, and minified picker size is measurable without the fixture", async t => {
  const { page } = await open(t, 390);
  await page.evaluate(() => window.pickerFixture.render("empty"));
  assert.equal(await page.getByText("No sources yet.").isVisible(), true);
  await start(page).press("Enter");
  assert.equal(await focused(button(page, "Select Add source")), true);
  await page.keyboard.press("Escape");
  assert.equal(await focused(start(page)), true);
  const sizes = await Promise.all(["picker.test.prototype.ts", "picker.test.styles.css"].map(async file => {
    const { outputFiles: [output] } = await bundle(file, "esm");
    return `${output.contents.length} B minified, ${gzipSync(output.contents).length} B gzip`;
  }));
  t.diagnostic(`Picker JavaScript: ${sizes[0]}. Picker CSS: ${sizes[1]}.`);
});

test("selection follows a replacement control only when its key, meaning and route still match", async t => {
  const { page } = await open(t, 390);
  await start(page).press("Enter");
  await page.evaluate(() => window.pickerFixture.render("renamed"));
  assert.equal(await focused(button(page, "Select Import video")), true);
  await page.keyboard.press("Enter");
  await comment(page).fill(noteText);
  await page.evaluate(() => window.pickerFixture.render("stale"));
  await button(page, "Keep note").press("Enter");
  assert.equal(await readNote(page), undefined);
  assert.equal(await comment(page).inputValue(), noteText);
  await page.keyboard.press("Escape");
  for (const scenario of ["missing", "stale", "duplicate", "wrong-route"] as const) {
    await page.evaluate(() => window.pickerFixture.render("original"));
    await start(page).press("Enter");
    await page.evaluate(scene => window.pickerFixture.render(scene), scenario);
    assert.equal(await focused(button(page, "Cancel review")), true, scenario);
    if (scenario === "wrong-route" || scenario === "duplicate")
      assert.equal(await page.getByRole("button", { name: /^Select / }).count(), 0);
    await page.keyboard.press("Escape");
    assert.equal(await focused(start(page)), true);
  }
  assert.deepEqual(await actions(page), untouched);
});
