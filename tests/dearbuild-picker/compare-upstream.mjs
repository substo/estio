import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { chromium } from "playwright";

// Opt-in experiment. Only use the reviewed artifacts in picker-comparison.md.
const [sitepingDir, loupeDir] = process.argv.slice(2);
assert.ok(sitepingDir && loupeDir, "Supply the reviewed SitePing dist and Loupe assets directories.");
const sitepingEntry = resolve(sitepingDir, "index.global.js");
const loupeEntry = resolve(loupeDir, "index.ts-cNkMbHOJ.js");
const fixtureDir = "tests/dearbuild-picker";
const origin = "https://picker.fixture.invalid";
const path = "/studio/library";
const url = origin + path + "?ref=DECOY_URL_TOKEN#DECOY_FRAGMENT";
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";
const key = "studio.library.add-source";
const note = "Keep the original notes.";
const loupeMessages = ["INSTALL_CONSOLE_BRIDGE", "GET_ACCOUNT_TIER", "DETECT_PROJECT", "GET_PROJECTS"];
const untouched = { add: 0, similar: 0, input: 0, submit: 0, pointer: 0, touch: 0 };
const libraryButtons = ".library-actions button";
const nestedIcon = `${libraryButtons}:first-child .icon span`;
const feedbackForm = page => page.getByRole("dialog", { name: "Feedback form" });
const loupeComment = page => page.locator("loupe-root textarea").first();
let browser;
let fixture;
let styles;
let scripts;

const bundle = async entry => (await build({
  entryPoints: [entry], bundle: true, minify: true, format: "iife", write: false, platform: "browser",
})).outputFiles[0].text;

before(async () => {
  const [html, css, library, siteping, loupe, esm, shared, ...loupeAssets] = await Promise.all([
    readFile(`${fixtureDir}/library.test.fixture.html`, "utf8"),
    readFile(`${fixtureDir}/picker.test.styles.css`, "utf8"),
    bundle(`${fixtureDir}/library.test.fixture.ts`),
    readFile(sitepingEntry, "utf8"),
    bundle(loupeEntry),
    readFile(resolve(sitepingDir, "index.js")),
    readFile(resolve(sitepingDir, "chunk-IECLXGMU.js")),
    ...[loupeEntry, ...["utils-Bm_Z5sX4.js", "constants-Bs-7MSOh.js", "tier-gates-BZ8qL9BD.js"]
      .map(file => resolve(loupeDir, file))].map(file => readFile(file)),
  ]);
  assert.doesNotMatch(esm.toString(), /\.\/chunk-(?!IECLXGMU)/);
  fixture = html;
  styles = css;
  scripts = { library, siteping, loupe };
  for (const [label, assets] of [
    ["SitePing ESM startup", [esm, shared]],
    ["SitePing standalone JavaScript", [siteping]],
    ["Loupe content JavaScript with inline CSS and three imports", loupeAssets],
  ]) {
    const bytes = assets.reduce((sum, asset) => sum + Buffer.byteLength(asset), 0);
    const gzip = assets.reduce((sum, asset) => sum + gzipSync(asset).length, 0);
    console.log(`${label}: ${bytes} B shipped/minified, ${gzip} B gzip`);
  }
  browser = await chromium.launch({
    channel: "chrome",
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  console.log(`Chrome ${browser.version()}`);
});
after(async () => { await browser?.close(); });

async function open(t, candidate, touch = false) {
  const context = await browser.newContext({
    viewport: { width: touch ? 390 : 1280, height: 844 },
    offline: true,
    serviceWorkers: "block",
    isMobile: touch,
    hasTouch: touch,
    reducedMotion: "reduce",
  });
  const errors = [];
  const requests = [];
  let loads = 1;
  const page = await context.newPage();
  page.setDefaultTimeout(3000);
  page.on("pageerror", error => errors.push(error.message));
  context.on("request", request => requests.push(`${request.method()} ${request.url().split("#")[0]}`));
  await page.addInitScript(({ candidate, loupeMessages }) => {
    // Let Playwright locate controls inside the closed widget roots.
    const attachShadow = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (options) {
      const mode = this.matches("siteping-widget, loupe-root") ? "open" : options.mode;
      return attachShadow.call(this, { ...options, mode });
    };
    if (candidate === "siteping") window.process = { env: { NODE_ENV: "development" } };
    window.comparison = { candidate, messages: [], writes: [], errors: [], violations: [] };
    document.addEventListener("securitypolicyviolation", event => {
      window.comparison.violations.push([event.violatedDirective, event.blockedURI]);
    });
    if (candidate === "loupe") {
      // Supply the content script's message transport only. No privileged APIs.
      chrome.runtime = {
        onMessage: { addListener: listener => { window.comparison.receive = listener; } },
        async sendMessage(message) {
          window.comparison.messages.push(message.type);
          if (loupeMessages.includes(message.type)) return undefined;
          throw new Error(`Unexpected bridge request: ${message.type}`);
        },
      };
    }
  }, { candidate, loupeMessages });
  const html = fixture
    .replace("</head>", () => `<style>${styles}</style></head>`)
    .replace("</body>", () => [scripts.library, scripts[candidate]].filter(Boolean)
      .map(script => `<script>${script.replace(/<\/script/gi, "<\\/script")}</script>`).join("") + "</body>");
  await context.route("**/*", route => {
    const request = route.request();
    if (request.url() === url.split("#")[0] && request.method() === "GET" && request.resourceType() === "document") {
      return route.fulfill({ contentType: "text/html", headers: { "content-security-policy": csp }, body: html });
    }
    return route.abort();
  });
  t.after(async () => {
    try {
      assert.deepEqual(await page.evaluate(() => window.comparison.violations), []);
      assert.deepEqual(await page.evaluate(() => window.comparison.errors), []);
      assert.deepEqual(errors, []);
      assert.deepEqual(requests, Array(loads).fill(`GET ${url.split("#")[0]}`));
    } finally {
      await context.close();
    }
  });
  await page.goto(url);
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  return { page, async reload() { loads++; await page.reload(); } };
}

async function render(page, scenario = "original") {
  await page.evaluate(({ scenario, key, libraryButtons }) => {
    window.pickerFixture.render(scenario === "same-label" ? "duplicate" : scenario);
    const buttons = [...document.querySelectorAll(libraryButtons)];
    const original = buttons[0];
    const attribute = window.comparison.candidate === "siteping" ? "data-feedback-anchor" : "data-testid";
    if (scenario !== "missing") {
      original.setAttribute(attribute, key);
      original.setAttribute("data-test-semantic-version", scenario === "stale" ? "2" : "1");
    }
    if (scenario === "duplicate" || scenario === "same-label") {
      buttons[1].setAttribute(attribute, key);
    }
    if (scenario === "same-label" || scenario === "duplicate-label") buttons[1].lastChild.textContent = "Add source";
    if (scenario === "no-control") buttons.forEach(button => button.remove());
  }, { scenario, key, libraryButtons });
}

async function mountSitePing(page, record) {
  await page.evaluate(record => {
    const cmp = window.comparison;
    const records = record ? [hydrate(record)] : [];
    function hydrate(input) {
      return {
        ...input, id: "fixture-feedback", createdAt: new Date(0), updatedAt: new Date(0),
        annotations: input.annotations.map(annotation => ({
          ...annotation, id: "fixture-annotation", feedbackId: "fixture-feedback", createdAt: new Date(0),
        })),
      };
    }
    cmp.widget = window.SitePing.initSiteping({
      // An in-process store keeps feedback inside the fixture.
      projectName: "synthetic-library",
      identity: { name: "Synthetic reviewer", email: "fixture@example.invalid" },
      onError: error => cmp.errors.push(error.message),
      store: {
        async getFeedbacks() {
          // Return all records to check the widget's own route filter.
          return { feedbacks: records, total: records.length };
        },
        async createFeedback(input) {
          cmp.writes.push(input);
          const created = hydrate(input);
          records.push(created);
          return created;
        },
      },
    });
  }, record);
}

async function startSitePing(page, gesture = "click") {
  const fab = page.locator("siteping-widget .sp-fab");
  const annotate = page.getByRole("menuitem", { name: "Create new annotation" });
  if (gesture === "press") {
    await fab.press("Enter");
    await page.waitForFunction(() => document.querySelector("siteping-widget").shadowRoot.activeElement?.dataset.itemId === "chat");
    await page.keyboard.press("ArrowDown");
    assert.equal(await annotate.evaluate(element => element === element.getRootNode().activeElement), true);
    await page.keyboard.press("Enter");
  } else {
    await fab[gesture]();
    await annotate[gesture]();
  }
}

async function submitSitePing(page) {
  await feedbackForm(page).getByLabel("Feedback message").fill(note);
  await feedbackForm(page).getByRole("button", { name: "Send", exact: true }).click();
  await feedbackForm(page).waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.comparison.writes.length), 1);
  return page.evaluate(() => window.comparison.writes[0]);
}

const readActions = page => page.evaluate(() => window.pickerFixture.actions);
const readStorage = page => page.evaluate(() => ({
  local: Object.keys(localStorage).sort(),
  session: Object.keys(sessionStorage).sort(),
}));

async function pickAt(page, selector, touch = false, rightSide = false) {
  const bounds = await page.locator(selector).first().boundingBox();
  assert.ok(bounds);
  const x = bounds.x + bounds.width * (rightSide ? 0.85 : 0.5);
  const y = bounds.y + bounds.height / 2;
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

async function readSitePingPlacement(page) {
  await page.evaluate(() => window.comparison.widget.refresh());
  return page.evaluate(selector => {
    const marker = document.querySelector('[data-feedback-id="fixture-feedback"]');
    if (!marker || !marker.checkVisibility({ visibilityProperty: true })) return null;
    const { x, y, width, height } = marker.getBoundingClientRect();
    const cx = x + width / 2;
    const cy = y + height / 2;
    const index = [...document.querySelectorAll(selector)].findIndex(button => {
      const r = button.getBoundingClientRect();
      return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
    });
    return { button: index < 0 ? null : index + 1, cx, cy, approximate: Boolean(marker.title) };
  }, libraryButtons);
}

test("First-party pin remains on its unique key when a second button uses the same label", async t => {
  const { page } = await open(t, "first-party");
  await page.getByRole("button", { name: "Enter Review mode" }).press("Enter");
  await page.keyboard.press("Enter");
  await page.getByLabel("Comment", { exact: true }).fill(note);
  await page.getByRole("button", { name: "Keep note" }).press("Enter");
  const original = await page.evaluate(() => window.pickerFixture.result());
  await page.evaluate(selector => {
    window.pickerFixture.render("original");
    document.querySelectorAll(selector)[1].lastChild.textContent = "Add source";
  }, libraryButtons);
  assert.equal(await page.getByRole("button", { name: "Add source", exact: true }).count(), 2);
  assert.deepEqual(await page.evaluate(() => window.pickerFixture.result()), original);
  assert.equal(original.anchor.key, key);
  const marker = await page.locator(".review-pin").boundingBox();
  const first = await page.locator(libraryButtons).first().boundingBox();
  assert.ok(Math.abs(marker.x + marker.width / 2 - first.x - first.width / 2) < 1);
});

test("SitePing mouse capture, storage and marker recovery", async t => {
  const { page, reload } = await open(t, "siteping");
  await render(page);
  await mountSitePing(page);
  await startSitePing(page);
  await pickAt(page, nestedIcon);
  const nested = await submitSitePing(page);
  assert.deepEqual(await readActions(page), untouched);
  assert.equal(nested.annotations[0].anchorKey, key);
  assert.equal(nested.annotations[0].elementTag, "SPAN");
  assert.equal(nested.message, note);
  assert.equal(nested.url, path);
  assert.equal(nested.screenshotDataUrl, null);
  assert.equal(nested.diagnostics, null);
  t.diagnostic(`Nested capture ${JSON.stringify(nested.annotations[0])}`);
  t.diagnostic(`Store fields ${Object.keys(nested).sort().join(", ")}`);
  assert.deepEqual(await readStorage(page), { local: ['siteping_own_feedback:["synthetic-library",null]'], session: [] });
  assert.equal(await page.evaluate(() => localStorage.getItem(Object.keys(localStorage)[0])), '["fixture-feedback"]');
  assert.equal((await readSitePingPlacement(page)).button, 1);

  await reload();
  await render(page);
  await mountSitePing(page);
  await startSitePing(page);
  await pickAt(page, libraryButtons, false, true);
  const control = await submitSitePing(page);
  assert.equal(control.annotations[0].elementTag, "BUTTON");
  assert.equal(control.annotations[0].anchorKey, key);
  const wide = await readSitePingPlacement(page);
  assert.equal(wide.button, 1);
  await page.setViewportSize({ width: 390, height: 844 });
  const narrow = await readSitePingPlacement(page);
  assert.equal(narrow.button, 1);
  assert.notEqual(wide.cx, narrow.cx);
  t.diagnostic(`Resized BUTTON pin ${JSON.stringify(narrow)}`);
  await reload();
  await render(page);
  await mountSitePing(page, control);
  assert.equal((await readSitePingPlacement(page)).button, 1);
  for (const scenario of ["renamed", "duplicate-label", "duplicate", "same-label", "missing", "stale", "no-control", "wrong-route"]) {
    await render(page, scenario);
    if (scenario === "wrong-route") {
      await page.evaluate(() => history.replaceState(null, "", "/studio/other"));
    }
    const result = await readSitePingPlacement(page);
    t.diagnostic(`${scenario} BUTTON pin ${JSON.stringify(result)}`);
    if (scenario === "no-control" || scenario === "wrong-route") assert.equal(result, null, scenario);
    else assert.equal(result?.button, 1, scenario);
  }
});

test("SitePing phone tap and desktop keyboard paths", async t => {
  const { page: phone } = await open(t, "siteping", true);
  await render(phone);
  await mountSitePing(phone);
  await startSitePing(phone, "tap");
  await pickAt(phone, nestedIcon, true);
  const tapped = await submitSitePing(phone);
  assert.equal(tapped.annotations[0].elementTag, "SPAN");
  assert.equal(tapped.annotations[0].anchorKey, key);
  assert.deepEqual(await readActions(phone), untouched);

  const { page } = await open(t, "siteping");
  await render(page);
  await mountSitePing(page);
  await page.locator(libraryButtons).first().focus();
  await startSitePing(page, "press");
  await page.keyboard.press("Enter");
  await feedbackForm(page).waitFor();
  await page.keyboard.press("Escape");
  await feedbackForm(page).waitFor({ state: "hidden" });
  assert.deepEqual(await readActions(page), untouched);
  await startSitePing(page, "press");
  const underlying = page.locator(libraryButtons).first();
  for (let i = 0; i < 10 && !(await underlying.evaluate(el => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  assert.equal(await underlying.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press("Space");
  assert.equal((await readActions(page)).add, 1);
  t.diagnostic("Space on the underlying focused button still activates the Library while annotation mode is on.");
  await page.keyboard.press("Escape");
  await startSitePing(page);
  await pickAt(page, "#library li");
  const privateCapture = await submitSitePing(page);
  assert.match(privateCapture.annotations[0].textSnippet, /DECOY_PRIVATE_TITLE/);
  assert.doesNotMatch(JSON.stringify(privateCapture), /DECOY_(RECORD_ID|DOM_TOKEN|FORM_VALUE|URL_TOKEN|FRAGMENT)/);
});

const activateLoupe = page => page.evaluate(() => {
  window.comparison.receive({ type: "ENSURE_ANNOTATION_MODE" }, {}, () => {});
});

const loupeData = page => page.evaluate(() => new Promise(resolve => {
  window.comparison.receive({ type: "GET_CONTENT_DATA" }, {}, resolve);
}));

async function saveLoupe(page) {
  await loupeComment(page).fill(note);
  await loupeComment(page).press("Enter");
  const data = await loupeData(page);
  assert.equal(data.annotations.length, 1);
  assert.equal(data.annotations[0].comment, note);
  return data;
}

test("Loupe content picker captures a nested icon and keeps document coordinates", async t => {
  const { page, reload } = await open(t, "loupe");
  await render(page);
  await activateLoupe(page);
  await pickAt(page, nestedIcon);
  const original = await saveLoupe(page);
  const pin = original.annotations[0];
  assert.equal(pin.domContext.tagName, "SPAN");
  assert.equal(original.url, url);
  assert.deepEqual(await readActions(page), untouched);
  t.diagnostic(`Nested capture ${JSON.stringify({
    selector: pin.domContext.selector, fragile: pin.domContext.selectorFragile, parentHTML: pin.domContext.parentHTML,
    position: pin.position, url: original.url, fields: Object.keys(original),
  })}`);

  await page.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual((await loupeData(page)).annotations[0].position, pin.position);
  const icon = await page.locator(nestedIcon).boundingBox();
  assert.ok(icon);
  const markerX = await page.locator("loupe-root .loupe-pin").evaluate(element => parseFloat(element.style.left));
  assert.equal(markerX, pin.position.x);
  assert.ok(Math.abs(markerX - (icon.x + icon.width / 2)) > 1);
  for (const scenario of ["renamed", "duplicate-label", "duplicate", "same-label", "missing", "stale", "no-control"]) {
    await render(page, scenario);
    assert.deepEqual((await loupeData(page)).annotations[0], pin, scenario);
  }
  await render(page, "wrong-route");
  await page.evaluate(() => history.replaceState(null, "", "/studio/other"));
  await page.waitForFunction(() => document.querySelector("loupe-root").shadowRoot.textContent.includes("URL changed"));
  assert.deepEqual((await loupeData(page)).annotations, []);

  await page.evaluate(url => history.replaceState(null, "", url), url);
  await reload();
  await render(page, "renamed");
  assert.deepEqual((await loupeData(page)).annotations, []);
  await activateLoupe(page);
  await pickAt(page, libraryButtons, false, true);
  const direct = (await saveLoupe(page)).annotations[0].domContext;
  assert.equal(direct.tagName, "BUTTON");
  assert.equal(direct.selector, `[data-testid="${key}"]`);
  t.diagnostic(`Direct selector ${direct.selector}. Ancestors ${JSON.stringify(direct.ancestors)}`);
  assert.deepEqual(await readStorage(page), { local: [], session: [] });
  assert.deepEqual((await page.evaluate(() => window.comparison.messages)).sort(), [...loupeMessages].sort());
});

test("Loupe content phone tap, underlying keyboard activation and Library context capture", async t => {
  const { page: phone } = await open(t, "loupe", true);
  await render(phone);
  await activateLoupe(phone);
  await pickAt(phone, nestedIcon, true);
  assert.equal((await saveLoupe(phone)).annotations[0].domContext.tagName, "SPAN");
  assert.deepEqual(await readActions(phone), untouched);

  const { page } = await open(t, "loupe");
  await render(page);
  await page.getByRole("button", { name: "Add source", exact: true }).focus();
  await activateLoupe(page);
  await page.keyboard.press("Enter");
  assert.equal((await readActions(page)).add, 1);
  assert.deepEqual((await loupeData(page)).annotations, []);
  await pickAt(page, "#library li");
  const { domContext } = (await saveLoupe(page)).annotations[0];
  assert.match(domContext.outerHTML, /DECOY_RECORD_ID.*DECOY_DOM_TOKEN.*DECOY_PRIVATE_TITLE/);
});
