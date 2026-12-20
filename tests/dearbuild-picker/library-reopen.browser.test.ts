import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright";
import { libraryBrowser } from "./library-browser";
import type {} from "./library-reopen.test.fixture";

const open = libraryBrowser("library-reopen");
const header = '[data-dearbuild-placement="studio.library.add-source"]';
const empty = '[data-dearbuild-placement="studio.library.add-source-empty"]';
const search = '[data-dearbuild-placement="studio.library.search"]';
const dialog = (page: Page) => page.getByRole("dialog", { name: "Saved Library placement" });
const opener = (page: Page) => page.getByRole("button", { name: "Locate saved placement" });
const close = (page: Page) => dialog(page).getByRole("button", { name: "Close" });
const marker = (page: Page) => page.locator("[data-review-marker]");
const state = (page: Page) => page.evaluate(() => window.reopenFixture.state());
const render = (page: Page, scenario: Parameters<Window["reopenFixture"]["render"]>[0]) =>
  page.evaluate(scenario => window.reopenFixture.render(scenario), scenario);
const select = (page: Page, key: Parameters<Window["reopenFixture"]["select"]>[0]) =>
  page.evaluate(key => window.reopenFixture.select(key), key);

async function waitForPoint(page: Page, selector = header, x = 0.3, y = 0.65) {
  await page.waitForFunction(({ selector, x, y }) => {
    const button = document.querySelector(selector)?.getBoundingClientRect();
    const pin = document.querySelector("[data-review-marker]")?.getBoundingClientRect();
    return button && pin && Math.abs(pin.x + pin.width / 2 - button.x - button.width * x) < 1 &&
      Math.abs(pin.y + pin.height / 2 - button.y - button.height * y) < 1;
  }, { selector, x, y }).catch(async error => {
    const sample = await page.evaluate(({ selector, x, y }) => {
      const button = document.querySelector(selector)!;
      const rect = button.getBoundingClientRect();
      const app = document.getElementById("application")!;
      app.inert = false;
      const hit = document.elementFromPoint(rect.x + rect.width * x, rect.y + rect.height * y);
      app.inert = true;
      return {
        scrollY, hit: hit?.tagName, hitButton: !!hit && button.contains(hit), rect: rect.toJSON(),
        marker: document.querySelector("[data-review-marker]")?.getBoundingClientRect().toJSON(),
        status: document.querySelector(".fm-reviewbar [role=status]")?.textContent,
      };
    }, { selector, x, y });
    throw new Error(JSON.stringify(sample), { cause: error });
  });
  await expectStatus(page, "Saved Library control marked.");
}

async function expectStatus(page: Page, text: string) {
  await dialog(page).getByText(text, { exact: true }).waitFor();
}

async function expectOrdinaryActionsIdle(page: Page) {
  const { actions, navigation } = await state(page);
  assert.deepEqual(actions, { click: 0, pointerdown: 0, touchstart: 0, submit: 0, input: 0 });
  assert.deepEqual(navigation, []);
}

async function clickBehindMarker(page: Page, tap = false) {
  const rect = await marker(page).boundingBox();
  assert.ok(rect);
  const [x, y] = [rect.x + rect.width / 2, rect.y + rect.height / 2];
  if (tap) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await expectOrdinaryActionsIdle(page);
  assert.equal(await marker(page).count(), 1);
}

test("desktop locates the saved point across rename, replacement, layout, resize and scroll", async t => {
  const { page } = await open(t);
  await opener(page).press("Enter");
  await waitForPoint(page);
  assert.equal(await close(page).evaluate(button => document.activeElement === button), true);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await close(page).evaluate(button => document.activeElement === button), true);
  await clickBehindMarker(page);

  await page.locator(header).evaluate(button => {
    const replacement = button.cloneNode(true) as HTMLButtonElement;
    replacement.textContent = "Import video or file";
    replacement.style.marginTop = "45px";
    button.replaceWith(replacement);
  });
  await waitForPoint(page);
  await page.locator(header).evaluate(button => { (button as HTMLElement).style.transform = "translateY(-8px)"; });
  await waitForPoint(page);
  await page.setViewportSize({ width: 520, height: 844 });
  await waitForPoint(page);
  await page.evaluate(() => {
    document.body.style.minHeight = "220vh";
    const space = document.createElement("div");
    space.style.height = "260px";
    document.getElementById("application")!.prepend(space);
  });
  await waitForPoint(page);
  await page.mouse.move(20, 200);
  await page.mouse.wheel(0, 100);
  await page.waitForFunction(() => scrollY === 100);
  await waitForPoint(page);
  await page.evaluate(() => scrollTo({ top: 830, behavior: "instant" }));
  await expectStatus(page, "The saved Library control is out of view.");
  assert.equal(await marker(page).count(), 0);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForFunction(() => scrollY === 0);
  await waitForPoint(page);

  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  assert.equal(await opener(page).evaluate(button => document.activeElement === button), true);
  assert.deepEqual(await state(page), { reattach: 0, exits: 1, navigation: [], inert: false,
    actions: { click: 0, pointerdown: 0, touchstart: 0, submit: 0, input: 0 } });
});

test("phone marks the actual search control and a tap cannot submit the form", async t => {
  const { page } = await open(t, 390);
  await render(page, { populated: true });
  await select(page, "search");
  await opener(page).tap();
  await waitForPoint(page, search, 0.5, 0.5);
  await clickBehindMarker(page, true);
  assert.equal(await dialog(page).evaluate(layer => {
    const bar = layer.querySelector(".fm-reviewbar")!.getBoundingClientRect();
    return bar.left >= 0 && bar.right <= innerWidth && bar.top >= 0 && bar.bottom <= innerHeight;
  }), true);
  await close(page).tap();
  assert.equal(await opener(page).evaluate(button => document.activeElement === button), true);
  await page.getByRole("button", { name: "Add source", exact: true }).tap();
  await page.getByRole("dialog", { name: "Add a source" }).waitFor();
});

test("a covering element and overflow clipping hide the saved point until it is visible again", async t => {
  const { page } = await open(t);
  await opener(page).click();
  await waitForPoint(page);
  const addCover = (pointerEvents: "auto" | "none") => page.locator(header).evaluate((button, pointerEvents) => {
    const cover = document.createElement("div");
    const { left, top, width, height } = button.getBoundingClientRect();
    cover.id = "cover";
    cover.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;height:${height}px;z-index:59;background:white`;
    cover.style.pointerEvents = pointerEvents;
    document.body.append(cover);
  }, pointerEvents);
  await addCover("auto");
  await expectStatus(page, "The saved Library control is out of view.");
  assert.equal(await marker(page).count(), 0);
  await page.locator("#cover").evaluate(cover => cover.remove());
  await waitForPoint(page);
  await addCover("none");
  await expectStatus(page, "The saved Library control is out of view.");
  assert.equal(await marker(page).count(), 0);
  await page.locator("#cover").evaluate(cover => cover.remove());
  await waitForPoint(page);
  await page.locator(header).evaluate(button => {
    const clip = document.createElement("div");
    clip.id = "clip";
    clip.style.cssText = "width: 2px; overflow: hidden";
    button.before(clip);
    clip.append(button);
  });
  await expectStatus(page, "The saved Library control is out of view.");
  assert.equal(await marker(page).count(), 0);
  await page.locator("#clip").evaluate(clip => clip.replaceWith(...clip.childNodes));
  await waitForPoint(page);
  assert.equal((await state(page)).reattach, 0);
});

test("empty-state placement stays detached when populated, even after it returns beside the header", async t => {
  const { page } = await open(t, 390);
  await select(page, "empty");
  await opener(page).tap();
  await waitForPoint(page, empty, 0.5, 0.5);
  await render(page, { populated: true });
  await expectStatus(page, "Saved placement unavailable. Reattachment required.");
  await render(page, {});
  await page.locator(empty).waitFor();
  await expectStatus(page, "Saved placement unavailable. Reattachment required.");
  assert.equal(await marker(page).count(), 0);
  assert.equal((await state(page)).reattach, 1);
});

for (const issue of ["duplicate", "version reversal", "hidden", "replaced root", "different view", "route"] as const) {
  test(`${issue} requires reattachment and recovery cannot revive the old marker`, async t => {
    const { page } = await open(t);
    await opener(page).click();
    await waitForPoint(page);
    await page.locator(header).evaluate((button, issue) => {
      switch (issue) {
        case "duplicate": {
          const duplicate = button.cloneNode() as HTMLButtonElement;
          duplicate.hidden = true;
          duplicate.id = "duplicate";
          button.after(duplicate);
          break;
        }
        case "version reversal":
          button.setAttribute("data-dearbuild-placement-version", "2");
          button.setAttribute("data-dearbuild-placement-version", "1");
          break;
        case "hidden": (button as HTMLButtonElement).hidden = true; break;
        case "replaced root": window.reopenFixture.render({ remount: true }); break;
        case "different view": window.reopenFixture.render({ view: "channels" }); break;
        case "route":
          history.pushState(null, "", "/studio/trends");
          dispatchEvent(new PopStateEvent("popstate"));
          break;
      }
    }, issue);
    await expectStatus(page, "Saved placement unavailable. Reattachment required.");
    await page.evaluate(() => {
      document.getElementById("duplicate")?.remove();
      window.reopenFixture.render({});
      document.querySelector<HTMLButtonElement>('[data-dearbuild-placement="studio.library.add-source"]')!.hidden = false;
      if (location.pathname !== "/studio/library") history.back();
    });
    await expectStatus(page, "Saved placement unavailable. Reattachment required.");
    assert.equal(await marker(page).count(), 0);
    assert.equal((await state(page)).reattach, 1);
  });
}

for (const [kind, message] of [
  ["page", "Saved for the whole Library page. Page content may have changed."],
  ["region", "Historical Library area. Reattach to mark a current area."],
] as const) {
  test(`${kind} has a text-only indication without a guessed marker or private details`, async t => {
    const { page } = await open(t, 390);
    await render(page, { populated: true });
    await select(page, kind);
    await opener(page).press("Enter");
    await expectStatus(page, message);
    assert.equal(await dialog(page).locator("button").count(), 1);
    assert.equal(await marker(page).count(), 0);
    assert.doesNotMatch(await dialog(page).innerHTML(), /SYNTHETIC_|library-root-v1|studio\.library\./);
  });
}

test("a filtered view cannot locate even a matching key", async t => {
  const { page } = await open(t);
  await render(page, { query: "SYNTHETIC_QUERY" });
  await opener(page).click();
  await expectStatus(page, "Saved placement unavailable. Reattachment required.");
  assert.equal(await marker(page).count(), 0);
  assert.equal((await state(page)).reattach, 1);
});

test("suspension hides the marker, checks fresh geometry on resume and leaves Close available", async t => {
  const { page } = await open(t);
  await opener(page).click();
  await waitForPoint(page);
  await page.evaluate(() => window.reopenFixture.pause(true));
  await expectStatus(page, "Checking Review access…");
  assert.equal(await marker(page).count(), 0);
  assert.equal(await close(page).evaluate(button => document.activeElement === button), true);
  await page.locator(header).evaluate(button => (button as HTMLElement).style.marginTop = "45px");
  await page.evaluate(() => window.reopenFixture.pause(false));
  await waitForPoint(page);
  await page.evaluate(() => window.reopenFixture.pause(true));
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  assert.equal(await opener(page).evaluate(button => document.activeElement === button), true);
  await expectOrdinaryActionsIdle(page);
});

test("abort during a pause restores focus and late resume cannot bring the view back", async t => {
  const { page } = await open(t, 390);
  await opener(page).tap();
  await waitForPoint(page);
  await page.evaluate(() => {
    window.reopenFixture.pause(true);
    window.reopenFixture.deny();
    window.reopenFixture.pause(false);
  });
  await dialog(page).waitFor({ state: "detached" });
  assert.equal(await marker(page).count(), 0);
  assert.equal(await opener(page).evaluate(button => document.activeElement === button), true);
  assert.equal((await state(page)).inert, false);
  assert.equal((await state(page)).exits, 0);
  await expectOrdinaryActionsIdle(page);
});

test("the idle view does not poll the Library and active abort removes its marker", async t => {
  const { page } = await open(t);
  await opener(page).click();
  await waitForPoint(page);
  const reads = await page.locator("main").evaluate(async root => {
    let reads = 0;
    root.querySelectorAll = new Proxy(root.querySelectorAll, {
      apply(query, target, args) {
        reads++;
        return Reflect.apply(query, target, args);
      },
    });
    for (let count = 0; count < 2; count++) await new Promise(requestAnimationFrame);
    const settled = reads;
    for (let count = 0; count < 8; count++) await new Promise(requestAnimationFrame);
    window.reopenFixture.deny();
    await new Promise(requestAnimationFrame);
    return reads - settled;
  });
  assert.equal(reads, 0);
  await dialog(page).waitFor({ state: "detached" });
  assert.equal(await marker(page).count(), 0);
  assert.equal(await opener(page).evaluate(button => document.activeElement === button), true);
  assert.equal((await state(page)).inert, false);
});

test("a browser without paint visibility evidence withholds the marker", async t => {
  const { page } = await open(t);
  await page.evaluate(() => Reflect.deleteProperty(IntersectionObserverEntry.prototype, "isVisible"));
  await opener(page).press("Enter");
  await expectStatus(page, "The browser could not verify the saved control’s visibility.");
  assert.equal(await marker(page).count(), 0);
  assert.equal((await state(page)).reattach, 0);
});

test("ordinary and pre-aborted visits leave real Library actions available", async t => {
  const { page } = await open(t);
  const add = page.getByRole("button", { name: "Add source", exact: true });
  const addDialog = page.getByRole("dialog", { name: "Add a source" });
  assert.equal(await marker(page).count(), 0);
  assert.equal((await state(page)).inert, false);
  await add.click();
  await addDialog.waitFor();
  await page.keyboard.press("Escape");
  await addDialog.waitFor({ state: "detached" });
  await page.evaluate(() => window.reopenFixture.deny());
  await opener(page).press("Enter");
  assert.equal(await dialog(page).count(), 0);
  assert.equal((await state(page)).inert, false);
  await add.press("Enter");
  await addDialog.waitFor();
});
