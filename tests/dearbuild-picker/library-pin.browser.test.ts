import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import loadConfig from "tailwindcss/loadConfig";
import type { LibraryPinPlacement } from "../../lib/build/library-pin-resolution";
import type {} from "./library-pin.test.fixture";

const documentUrl = "https://library.fixture.invalid/studio/library?ref=SYNTHETIC_QUERY";
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
const headerKey = "studio.library.add-source";
const emptyKey = "studio.library.add-source-empty";
const searchKey = "studio.library.search";
const headerLabel = "Add source in the Library header";
const emptyLabel = "Add first source in the empty Library";
const searchLabel = "Submit Library search";
const anchor: LibraryPinPlacement = {
  key: headerKey, version: 1, routeTemplate: "/studio/library", viewportClass: "wide", position: { x: 0.25, y: 0.75 },
};

const mocks: Record<string, string> = {
  "next/link": `import { createElement, forwardRef } from "react";
    export default forwardRef(function Link({ href, prefetch, ...props }, ref) {
      return createElement("a", { ...props, href, ref });
    });`,
  "next/navigation": `const router = {
    push(href) { window.libraryPinNavigation.push(href); },
    refresh() { throw new Error("Unexpected refresh"); },
  }; export function useRouter() { return router; }`,
  "../(tenant)/library/item-actions": `const deny = () => { throw new Error("Unexpected item action"); };
    export { deny as archiveLibraryItemAction, deny as deleteLibraryItemAction, deny as previewLibraryDeleteAction };`,
  "./video-destination-actions": `export function findVideoDestinations() { throw new Error("Unexpected destination action"); }`,
  "./knowledge-erasure-control": `export function KnowledgeErasureControl() { return null; }`,
};
let browser: Browser | undefined;
let html: string;

before(async () => {
  const [bundle, tokens, form, globals, picker] = await Promise.all([
    build({
      entryPoints: ["tests/dearbuild-picker/library-pin.test.fixture.tsx"],
      bundle: true, write: false, jsx: "automatic", platform: "browser",
      define: { "process.env.NODE_ENV": JSON.stringify("production"), "process.env": "{}" },
      plugins: [{
        name: "offline-library-boundaries",
        setup(plugin) {
          plugin.onResolve({ filter: /.*/ }, ({ path }) =>
            Object.hasOwn(mocks, path) ? { path, namespace: "library-fixture" } : undefined);
          plugin.onLoad({ filter: /.*/, namespace: "library-fixture" }, ({ path }) =>
            ({ contents: mocks[path], resolveDir: process.cwd(), loader: "js" }));
        },
      }],
    }),
    readFile("components/form/tokens.css", "utf8"),
    readFile("components/form/form.css", "utf8"),
    readFile("app/globals.css", "utf8"),
    readFile("tests/dearbuild-picker/picker.test.styles.css", "utf8"),
  ]);
  const config = loadConfig(resolve("tailwind.config.ts"));
  config.content = [
    "app/(main)/studio/_components/library-*.tsx",
    "app/(main)/studio/_components/video-destination-picker.tsx",
    "components/form/*.tsx",
    "components/ui/{popover,sheet,dialog,tooltip}.tsx",
  ];
  const { css } = await postcss([tailwindcss(config)]).process(globals, { from: "app/globals.css" });
  html = `<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>${tokens}${css}${form}${picker} #review { position: fixed; bottom: 0; left: 0; }</style>
    </head><body><aside id="review" aria-label="Review fixture"></aside><div id="library"></div>
    <script>${bundle.outputFiles[0].text}</script></body></html>`;
  browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

async function open(t: TestContext, width = 1280) {
  assert.ok(browser);
  const phone = width === 390;
  const context = await browser.newContext({
    viewport: { width, height: 844 }, isMobile: phone, hasTouch: phone, offline: true,
    serviceWorkers: "block", reducedMotion: "reduce",
  });
  const errors: string[] = [];
  const requests: string[] = [];
  const page = await context.newPage();
  page.setDefaultTimeout(3000);
  page.on("pageerror", error => errors.push(error.message));
  context.on("request", request => requests.push(`${request.method()} ${request.url()}`));
  await context.route("**/*", route => {
    const request = route.request();
    return request.method() === "GET" && request.resourceType() === "document" && request.url() === documentUrl
      ? route.fulfill({ contentType: "text/html", headers: { "content-security-policy": csp }, body: html })
      : route.abort();
  });
  let documentLoads = 1;
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, Array(documentLoads).fill(`GET ${documentUrl}`));
  });
  await page.goto(`${documentUrl}#SYNTHETIC_FRAGMENT`);
  assert.deepEqual(errors, [], "The Library fixture must initialize without page errors");
  assert.equal(await page.evaluate(() => Boolean(window.libraryPinFixture)), true);
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  return {
    page,
    async reload() {
      documentLoads++;
      await page.reload();
    },
  };
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const pin = (page: Page) => page.locator(".review-pin");
const field = (page: Page) => page.getByLabel("Comment", { exact: true });
const focus = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
const render = (page: Page, scenario: Parameters<Window["libraryPinFixture"]["render"]>[0]) =>
  page.evaluate(scenario => window.libraryPinFixture.render(scenario), scenario);

async function targets(page: Page) {
  return page.evaluate(() => {
    const { context, listLibraryPinTargets } = window.libraryPinFixture;
    return listLibraryPinTargets(context()).map(({ key, version, label, rect }) =>
      ({ key, version, label, inViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight }));
  });
}

async function assertLibraryIdle(page: Page) {
  assert.deepEqual(await page.evaluate(() => ({
    events: window.libraryPinFixture.actions, navigation: window.libraryPinNavigation,
  })), {
    events: { click: 0, pointerdown: 0, touchstart: 0, submit: 0, input: 0 }, navigation: [],
  });
  assert.equal(await page.getByRole("dialog").count(), 0);
}

for (const width of [1280, 390]) {
  test(`real Library declarations and normal add, search and filter controls at ${width}px`, async t => {
    const { page } = await open(t, width);
    const persistent = [
      { key: headerKey, version: 1, label: headerLabel, inViewport: true },
      { key: searchKey, version: 1, label: searchLabel, inViewport: true },
    ];
    const empty = [...persistent, { key: emptyKey, version: 1, label: emptyLabel, inViewport: true }];
    assert.deepEqual(await targets(page), empty);
    for (const name of ["Add source", "Add your first source"]) {
      const trigger = button(page, name);
      await trigger.press("Enter");
      await page.getByRole("dialog", { name: "Add a source" }).waitFor();
      const input = page.getByLabel("Source URL or @handle");
      assert.equal(await input.evaluate(el => el === document.activeElement), true);
      await input.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.locator("#library button:focus").filter({ hasText: name }).waitFor();
    }

    await page.getByRole("searchbox", { name: "Search the library" }).fill("fixture query");
    await button(page, "Search").press("Enter");
    assert.deepEqual(await page.evaluate(() => window.libraryPinNavigation), ["/studio/library?q=fixture+query"]);
    await button(page, "Search filters").press("Enter");
    const filters = page.getByRole("dialog", { name: "Search filters" });
    await filters.waitFor();
    await filters.getByRole("combobox", { name: "Search in" }).press("Escape");
    await filters.waitFor({ state: "hidden" });

    for (const view of ["sources", "channels"] as const) {
      await render(page, { view, populated: true });
      await page.getByRole("heading", { name: "SYNTHETIC_SOURCE_TITLE" }).waitFor();
      assert.deepEqual(await targets(page), persistent);
      await render(page, { view });
      assert.deepEqual(await targets(page), empty);
    }
    await render(page, { query: "fixture query" });
    assert.match(await page.getByText("No matches for", { exact: false }).innerText(), /fixture query/);
    assert.deepEqual(await targets(page), persistent);
    await render(page, { query: "fixture query", hits: true });
    await page.getByRole("region", { name: "Search results" }).waitFor();
    assert.deepEqual(await targets(page), persistent);
    assert.equal(page.url(), `${documentUrl}#SYNTHETIC_FRAGMENT`);
  });
}

test("phone keyboard selection keeps the empty note unattached until explicit reattachment", async t => {
  const { page } = await open(t, 390);
  await button(page, "Enter Review mode").press("Enter");
  assert.equal(await focus(page), `Select ${headerLabel}`);
  await page.keyboard.press("Tab");
  assert.equal(await focus(page), `Select ${searchLabel}`);
  await page.keyboard.press("Tab");
  assert.equal(await focus(page), `Select ${emptyLabel}`);
  await page.keyboard.press("Space");
  assert.equal(await field(page).evaluate(el => el === document.activeElement), true);
  await field(page).fill("Keep this <note>.");
  await page.getByLabel("Goal (optional)").fill("Keep the original goal.");
  await button(page, "Keep note").press("Enter");
  assert.deepEqual(await page.evaluate(() => window.libraryPinFixture.picker.result()), {
    anchor: { ...anchor, key: emptyKey, viewportClass: "narrow", position: { x: 0.5, y: 0.5 } },
    comment: "Keep this <note>.", goal: "Keep the original goal.",
  });
  await pin(page).waitFor();

  await render(page, { populated: true });
  await pin(page).waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(({ anchor, emptyKey }) => {
    const { context, resolveLibraryPin } = window.libraryPinFixture;
    return resolveLibraryPin(context(), { ...anchor, key: emptyKey }, "attached");
  }, { anchor, emptyKey }), { status: "reattach" });
  await render(page, {});
  await button(page, "Reattach note").waitFor();
  await pin(page).waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(({ anchor, emptyKey }) => {
    const { context, resolveLibraryPin } = window.libraryPinFixture;
    return resolveLibraryPin(context(), { ...anchor, key: emptyKey }, "reattach");
  }, { anchor, emptyKey }), { status: "reattach" });

  await button(page, "Reattach note").press("Enter");
  await button(page, `Select ${headerLabel}`).press("Enter");
  assert.equal(await field(page).inputValue(), "Keep this <note>.");
  assert.equal(await page.getByLabel("Goal (optional)").inputValue(), "Keep the original goal.");
  await button(page, "Keep note").press("Enter");
  await pin(page).waitFor();
  const saved = await page.evaluate(() => window.libraryPinFixture.picker.result());
  assert.equal(saved?.anchor.key, headerKey);

  const searchIcon = await button(page, "Search").locator("svg").boundingBox();
  assert.ok(searchIcon);
  await button(page, "Enter Review mode").press("Enter");
  await page.touchscreen.tap(searchIcon.x + searchIcon.width / 2, searchIcon.y + searchIcon.height / 2);
  await field(page).waitFor();
  await field(page).press("Escape");
  assert.equal(await button(page, "Enter Review mode").evaluate(el => el === document.activeElement), true);
  assert.deepEqual(await page.evaluate(() => window.libraryPinFixture.picker.result()), saved);
  await assertLibraryIdle(page);
});

test("the nested icon stays inert in Review and the saved point follows the live control", async t => {
  const { page, reload } = await open(t);
  const icon = button(page, "Add source").locator("svg");
  const iconBox = await icon.boundingBox();
  assert.ok(iconBox);
  await button(page, "Enter Review mode").click();
  await page.mouse.click(iconBox.x + iconBox.width / 2, iconBox.y + iconBox.height / 2);
  await field(page).fill("Keep the placement.");
  await button(page, "Keep note").press("Enter");
  const note = await page.evaluate(() => window.libraryPinFixture.picker.result());
  assert.ok(note);
  assert.equal(note.anchor.key, headerKey);
  assert.ok(note.anchor.position.x < 0.4);
  assert.ok(note.anchor.position.y > 0.4 && note.anchor.position.y < 0.6);
  await assertLibraryIdle(page);

  await reload();
  await page.setViewportSize({ width: 390, height: 844 });
  const transition = await page.evaluate(({ note, headerKey }) => {
    const { context, render, picker, resolveLibraryPin } = window.libraryPinFixture;
    const old = context();
    const original = resolveLibraryPin(old, note.anchor, "attached");
    if (original.status !== "attached") throw new Error("Missing original target");
    render({ populated: true, remount: true });
    const current = context();
    const liveButton = current.root!.querySelector<HTMLButtonElement>(`[data-dearbuild-placement="${headerKey}"]`)!;
    liveButton.textContent = "SYNTHETIC_CHANGED_LABEL";
    liveButton.setAttribute("aria-label", "SYNTHETIC_CUSTOMER_LABEL");
    liveButton.style.transform = "translate(-18px, 36px)";
    picker.restore(note);
    const resolved = resolveLibraryPin(current, note.anchor, "attached");
    if (resolved.status !== "attached") throw new Error("Missing replacement");
    const shownPin = document.querySelector<HTMLElement>(".review-pin")!;
    return {
      previousConnected: original.target.button.isConnected,
      stale: resolveLibraryPin(old, note.anchor, "attached").status,
      rightButton: resolved.target.button === liveButton,
      label: resolved.target.label,
      yDelta: resolved.point.y - original.point.y,
      pinPoint: { x: parseFloat(shownPin.style.left), y: parseFloat(shownPin.style.top) },
      resolvedPoint: resolved.point,
      serialized: JSON.stringify(resolved.placement),
    };
  }, { note, headerKey });
  assert.equal(transition.previousConnected, false);
  assert.equal(transition.stale, "reattach");
  assert.equal(transition.rightButton, true);
  assert.equal(transition.label, headerLabel);
  assert.ok(transition.yDelta > 0);
  assert.ok(Math.abs(transition.pinPoint.x - transition.resolvedPoint.x) < 0.01);
  assert.ok(Math.abs(transition.pinPoint.y - transition.resolvedPoint.y) < 0.01);
  assert.deepEqual(JSON.parse(transition.serialized), note.anchor);
  assert.doesNotMatch(transition.serialized, /SYNTHETIC|https|ref=|#/);
  await pin(page).waitFor();
  await assertLibraryIdle(page);
});

test("the resolver withholds wrong views, invalid declarations and every collision inside the current root", async t => {
  const { page } = await open(t);
  const results = await page.evaluate(({ anchor, searchKey }) => {
    const { context, resolveLibraryPin, listLibraryPinTargets } = window.libraryPinFixture;
    const current = context();
    const root = current.root!;
    const keyAttr = "data-dearbuild-placement";
    const versionAttr = "data-dearbuild-placement-version";
    const live = root.querySelector<HTMLButtonElement>(`[${keyAttr}="${searchKey}"]`)!;
    const searchAnchor = { ...anchor, key: searchKey };
    const resolve = { search() { return resolveLibraryPin(current, searchAnchor, "attached").status; } };
    const outcome: Record<string, string | boolean> = { initial: resolve.search() };
    const duplicate = document.createElement("div");
    duplicate.setAttribute(keyAttr, searchKey);
    duplicate.hidden = true;
    document.body.append(duplicate);
    outcome.outsideCollision = resolve.search();
    root.append(duplicate);
    outcome.hiddenMalformedCollision = resolve.search();
    duplicate.remove();
    const visibleCollision = live.cloneNode(true) as HTMLButtonElement;
    root.append(visibleCollision);
    outcome.visibleCollision = resolve.search();
    visibleCollision.remove();

    live.setAttribute(versionAttr, "2");
    outcome.changedMeaning = resolve.search();
    live.setAttribute(versionAttr, "01");
    outcome.malformedVersion = resolve.search();
    live.removeAttribute(versionAttr);
    outcome.missingVersion = resolve.search();
    live.setAttribute(versionAttr, "1");
    live.type = "button";
    outcome.wrongButtonType = resolve.search();
    live.type = "submit";
    live.setAttribute(keyAttr, "studio.library.unknown");
    const known = listLibraryPinTargets(current);
    outcome.unknownKey = resolve.search();
    outcome.unknownOffered = known.some(choice => choice.button === live);
    live.setAttribute(keyAttr, searchKey);

    const form = live.closest("form")!;
    form.style.opacity = "0";
    outcome.transparentAncestor = resolve.search();
    form.style.opacity = "";
    live.style.visibility = "hidden";
    outcome.hiddenButton = resolve.search();
    live.style.visibility = "";
    form.hidden = true;
    outcome.hiddenAncestor = resolve.search();
    form.hidden = false;
    form.setAttribute("aria-hidden", "true");
    outcome.ariaHiddenAncestor = resolve.search();
    form.removeAttribute("aria-hidden");

    outcome.trendsView = resolveLibraryPin({ ...current, view: "trends" }, searchAnchor, "attached").status;
    outcome.wrongTemplate = resolveLibraryPin({ ...current, routeTemplate: "/studio" }, searchAnchor, "attached").status;
    const initialAddress = location.href;
    history.replaceState(null, "", "/studio/library/synthetic");
    outcome.wrongPage = resolve.search();
    history.replaceState(null, "", initialAddress);
    const placeholder = document.createComment("detached");
    live.replaceWith(placeholder);
    outcome.detachedButton = resolve.search();
    placeholder.replaceWith(live);
    outcome.recovered = resolve.search();
    return outcome;
  }, { anchor, searchKey });
  assert.deepEqual(results, {
    initial: "attached", outsideCollision: "attached", hiddenMalformedCollision: "reattach",
    visibleCollision: "reattach", changedMeaning: "reattach", malformedVersion: "reattach",
    missingVersion: "reattach", wrongButtonType: "reattach", unknownKey: "reattach", unknownOffered: false,
    transparentAncestor: "reattach", hiddenButton: "reattach", hiddenAncestor: "reattach", ariaHiddenAncestor: "reattach",
    trendsView: "reattach", wrongTemplate: "reattach", wrongPage: "reattach",
    detachedButton: "reattach", recovered: "attached",
  });
});

test("placement input accepts exact bounded data and ignores user text as selectors or labels", async t => {
  const { page } = await open(t);
  const results = await page.evaluate(anchor => {
    const { context, normalizeLibraryPinPlacement, resolveLibraryPin } = window.libraryPinFixture;
    let getterCalls = 0;
    const invalid = [
      null, [], {}, JSON.stringify(anchor), { ...anchor, key: "__proto__" }, { ...anchor, key: "constructor" },
      { ...anchor, key: 'studio.library.add-source"] , input[name="secret' },
      { ...anchor, version: "1" }, { ...anchor, version: 2 }, { ...anchor, version: NaN },
      { ...anchor, routeTemplate: `${anchor.routeTemplate}?q=PRIVATE` }, { ...anchor, viewportClass: "phone" },
      { ...anchor, selector: "input" }, { ...anchor, label: "PRIVATE_TEXT" },
      { ...anchor, [Symbol("extra")]: 1 }, { ...anchor, position: null }, { ...anchor, position: [0, 1] },
      { ...anchor, position: { x: -0.01, y: 1 } }, { ...anchor, position: { x: 0, y: 1.001 } },
      { ...anchor, position: { x: NaN, y: 0 } }, { ...anchor, position: { x: 0, y: Infinity } },
      { ...anchor, position: { x: "0", y: 1 } }, { ...anchor, position: { x: 0 } },
      { ...anchor, position: { x: 0, y: 1, z: 2 } }, Object.create(anchor),
      { ...anchor, get position() { getterCalls++; return anchor.position; } },
      { ...anchor, position: { x: 0, get y() { getterCalls++; return 0; } } },
    ];
    const rejected = invalid.every(value => normalizeLibraryPinPlacement(value) === undefined &&
      resolveLibraryPin(context(), value, "attached").status === "reattach");
    const copy = normalizeLibraryPinPlacement({ ...anchor, position: { x: -0, y: 0.9997 } });
    return { rejected, getterCalls, copy, negativeZero: Object.is(copy?.position.x, -0) };
  }, anchor);
  assert.deepEqual(results, {
    rejected: true, getterCalls: 0, copy: { ...anchor, position: { x: 0, y: 1 } }, negativeZero: false,
  });
  await assertLibraryIdle(page);
});
