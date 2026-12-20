import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright";
import { libraryBrowser } from "./library-browser";
import type {} from "./library-selection.test.fixture";

const open = libraryBrowser("library-selection");
const header = "Add source in the Library header";
const empty = "Add first source in the empty Library";
const search = "Submit Library search";
const comment = "  Keep the original\nCafe\u0301 ☕  ";
const goal = " Preserve\nmy notes.  ";
const reportedLabel = "Reviewer-reported";
const saveGuidance = "This selection comes from you. If you close the tab after you press Save, your comment may still be saved.";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const text = (page: Page) => page.getByRole("textbox", { name: "Comment", exact: true });
const purpose = (page: Page) => page.getByRole("textbox", { name: "Goal (optional)", exact: true });
const marker = (page: Page) => page.locator("[data-review-marker]");
const state = (page: Page) => page.evaluate(() => window.selectionFixture.state());
const pause = (page: Page, value: boolean) => page.evaluate(value => window.selectionFixture.pause(value), value);
const setReported = (page: Page, value: boolean) => page.evaluate(value => window.selectionFixture.reported(value), value);
const start = async (page: Page) => {
  await button(page, "Review").press("Enter");
  await button(page, header).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll(".fm-reviewbar button")].every(button => {
      const rect = button.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
    })), true);
};
const idle = async (page: Page) => {
  const { events, navigation } = await state(page);
  assert.deepEqual(events, { click: 0, pointerdown: 0, touchstart: 0, submit: 0, input: 0 });
  assert.deepEqual(navigation, []);
  assert.equal(await page.getByRole("dialog", { name: "Add a source" }).count(), 0);
};
const focus = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
const render = (page: Page, value: Parameters<Window["selectionFixture"]["render"]>[0]) =>
  page.evaluate(value => window.selectionFixture.render(value), value);

async function checkSelectionSource(page: Page, label: string, reported: boolean) {
  const dialog = page.getByRole("dialog", { name: "Library comment" });
  const description = await dialog.evaluate(element =>
    document.getElementById(element.getAttribute("aria-describedby")!)?.textContent);
  assert.equal(description, reported ? `${label} · ${reportedLabel}` : label);
  assert.equal(await dialog.getByText(reportedLabel, { exact: true }).count(), Number(reported));
  const save = button(page, "Save comment");
  assert.equal(await save.evaluate(element =>
    document.getElementById(element.getAttribute("aria-describedby") ?? "")?.textContent),
  reported ? saveGuidance : undefined);
  assert.equal(await dialog.getByText(saveGuidance, { exact: true }).isVisible(), reported);
}

for (const reported of [false, true]) {
  const mode = reported ? "reviewer-reported" : "legacy";
  test(`${mode} keyboard flow cancels a draft and retries a lost reply only with the original submission`, async t => {
    const { page } = await open(t);
    if (reported) await setReported(page, true);
    await start(page);
    assert.equal(await focus(page), header);
    await page.keyboard.press("Enter");
    await checkSelectionSource(page, header, reported);
    await text(page).fill(comment);
    await purpose(page).fill(goal);
    await page.keyboard.press("Escape");
    await page.locator("#review button:focus").waitFor();
    assert.equal((await state(page)).attempts.length, 0);

    await start(page);
    await page.keyboard.press("Space");
    assert.equal(await text(page).inputValue(), "");
    await text(page).fill(comment);
    await purpose(page).fill(goal);
    await pause(page, true);
    assert.equal(await text(page).isEditable(), false);
    await text(page).evaluate((element: HTMLTextAreaElement) => element.form!.requestSubmit());
    assert.equal((await state(page)).attempts.length, 0);
    await pause(page, false);
    await button(page, "Save comment").press("Enter");
    const { attempts: [original] } = await state(page);
    assert.equal(original.body, JSON.stringify({
      eventId: original.eventId, comment, goal,
      selection: { kind: "element", placement: { key: "studio.library.add-source", version: 1,
        routeTemplate: "/studio/library", viewportClass: "wide", position: { x: 0.5, y: 0.5 } } },
    }));

    await page.evaluate(() => window.selectionFixture.loseReply(0));
    const retry = button(page, "Try again");
    await retry.waitFor();
    const status = page.getByRole("dialog", { name: "Library comment" }).getByRole("status");
    assert.equal(await status.textContent(), reported
      ? "Could not confirm the save. Check Saved comments before you try again."
      : "Could not confirm the save. Try again to check the same comment.");
    await pause(page, true);
    assert.equal(await retry.count(), 0);
    await text(page).evaluate((element: HTMLTextAreaElement) => element.form!.requestSubmit());
    await pause(page, false);
    await retry.waitFor();
    const uncertain = await state(page);
    assert.equal(uncertain.attempts.length, 1);
    assert.deepEqual(uncertain.receipts, []);

    await retry.press("Enter");
    const { attempts, originalReused } = await state(page);
    assert.equal(attempts.length, 2);
    assert.equal(attempts[1].eventId, original.eventId);
    assert.deepEqual(Buffer.from(attempts[1].body), Buffer.from(original.body));
    assert.equal(originalReused, true);
    await page.evaluate(() => window.selectionFixture.answer(1));
    await button(page, "Done").press("Enter");
    await idle(page);
  });

  test(`${mode} mobile editor describes the selected page and region`, async t => {
    const { page } = await open(t, 390);
    if (reported) await setReported(page, true);
    await start(page);
    await button(page, "Select area").tap();
    await button(page, "Select area corners").waitFor();
    for (const key of ["Enter", "Shift+ArrowRight", "Shift+ArrowDown", "Enter"]) await page.keyboard.press(key);
    await checkSelectionSource(page, "Selected area in the Library", reported);
    await text(page).fill(comment);
    await button(page, "Cancel").tap();
    assert.equal((await state(page)).attempts.length, 0);

    await start(page);
    await button(page, "Whole page").tap();
    await checkSelectionSource(page, "Library page", reported);
    const bounds = await page.getByRole("dialog", { name: "Library comment" }).boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 844);
    await text(page).fill(comment);
    await button(page, "Save comment").tap();
    const { attempts: [original] } = await state(page);
    assert.equal(original.body, JSON.stringify({
      eventId: original.eventId, comment,
      selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "narrow" },
    }));
    await page.evaluate(() => window.selectionFixture.answer(0));
    await button(page, "Done").tap();
    await idle(page);
  });
}

test("a caller mode change invalidates both an unsent selection and an uncertain retry", async t => {
  const { page } = await open(t);
  await start(page);
  await button(page, header).press("Enter");
  await text(page).fill(comment);
  await setReported(page, true);
  await button(page, "Choose a target").waitFor();
  await text(page).evaluate((element: HTMLTextAreaElement) => element.form!.requestSubmit());
  assert.equal(await page.getByText(reportedLabel, { exact: true }).count(), 0);
  assert.equal((await state(page)).attempts.length, 0);

  await button(page, "Choose a target").press("Enter");
  await button(page, header).press("Enter");
  await checkSelectionSource(page, header, true);
  assert.equal(await text(page).inputValue(), comment);
  await button(page, "Save comment").press("Enter");
  await pause(page, true);
  await page.evaluate(() => window.selectionFixture.answer(0));
  await pause(page, false);
  await button(page, "Try again").waitFor();
  await setReported(page, false);
  await setReported(page, true);
  await page.getByText("The selection changed. The save could not be confirmed here. Check Saved comments.").waitFor();
  await text(page).evaluate((element: HTMLTextAreaElement) => element.form!.requestSubmit());
  assert.equal(await page.getByText(reportedLabel, { exact: true }).count(), 1);
  assert.equal(await button(page, "Try again").count(), 0);
  assert.equal(await button(page, "Choose a target").count(), 0);
  const result = await state(page);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.attempts[0].aborted, true);
  assert.deepEqual(result.receipts, []);
  await button(page, "Cancel").press("Enter");
  await idle(page);
});

test("keyboard selection survives remount, rename and resize, with only declared metadata", async t => {
  const { page } = await open(t);
  await start(page);
  assert.equal(await focus(page), header);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await focus(page), "Cancel review");
  await page.keyboard.press("Tab");
  assert.equal(await focus(page), header);
  await page.keyboard.press("Enter");
  await text(page).fill(comment);
  await purpose(page).fill(goal);
  await marker(page).waitFor();
  await render(page, { remount: true, populated: true });
  await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>('[data-dearbuild-placement="studio.library.add-source"]')!;
    button.textContent = "Import video";
    button.style.marginTop = "30px";
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => {
    const rect = document.querySelector('[data-dearbuild-placement="studio.library.add-source"]')!.getBoundingClientRect();
    const pin = document.querySelector("[data-review-marker]")?.getBoundingClientRect();
    return pin && Math.abs(pin.x + 7 - rect.x - rect.width / 2) < 1 && Math.abs(pin.y + 7 - rect.y - rect.height / 2) < 1;
  });
  await button(page, "Save comment").click();
  const { attempts: [attempt] } = await state(page);
  assert.deepEqual(JSON.parse(attempt.body), {
    eventId: attempt.eventId, comment, goal,
    selection: { kind: "element", placement: { key: "studio.library.add-source", version: 1,
      viewportClass: "wide", routeTemplate: "/studio/library", position: { x: 0.5, y: 0.5 } } },
  });
  await page.evaluate(() => window.selectionFixture.answer(0));
  await button(page, "Done").click();
  await page.locator("#review button:focus").waitFor();
  await idle(page);
});

test("touch reattachment preserves the draft after a missing control returns", async t => {
  const { page } = await open(t, 390);
  await start(page);
  await button(page, empty).tap();
  await text(page).fill(comment);
  await purpose(page).fill(goal);
  await render(page, { populated: true });
  await button(page, "Choose a target").waitFor();
  await render(page, {});
  assert.equal(await marker(page).count(), 0);
  await button(page, "Choose a target").tap();
  await button(page, header).waitFor();
  assert.equal(await focus(page), header);
  await button(page, header).tap({ position: { x: 22, y: 20 } });
  assert.equal(await text(page).inputValue(), comment);
  assert.equal(await purpose(page).inputValue(), goal);
  await button(page, "Save comment").tap();
  const { attempts } = await state(page);
  assert.equal(attempts.length, 1);
  const note = JSON.parse(attempts[0].body);
  assert.equal(note.selection.placement.key, "studio.library.add-source");
  assert.equal(note.selection.placement.viewportClass, "narrow");
  assert.ok(note.selection.placement.position.x < 0.4);
  assert.deepEqual([note.comment, note.goal], [comment, goal]);
  await idle(page);
});

test("pause interrupts a page save, discards late results and permits only deliberate, identical retry", async t => {
  const { page } = await open(t);
  await render(page, { view: "channels", query: "SYNTHETIC_SEARCH" });
  await start(page);
  await pause(page, true);
  await page.mouse.click(100, 100);
  await page.keyboard.press("/");
  assert.equal(await button(page, "Whole page").count(), 0);
  assert.equal(await button(page, search).count(), 0);
  await pause(page, false);
  await button(page, "Whole page").click();
  await text(page).fill(comment);
  await pause(page, true);
  assert.equal(await text(page).isEditable(), false);
  await page.locator("form:has(textarea)").evaluate((f: HTMLFormElement) => f.requestSubmit());
  assert.equal((await state(page)).attempts.length, 0);
  await pause(page, false);
  await button(page, "Save comment").click();
  await pause(page, true);
  await page.evaluate(() => window.selectionFixture.answer(0));
  await pause(page, false);
  await button(page, "Try again").waitFor();
  const initial = await state(page);
  assert.equal(initial.attempts.length, 1);
  assert.equal(initial.attempts[0].aborted, true);
  assert.deepEqual(initial.receipts, []);
  assert.deepEqual(JSON.parse(initial.attempts[0].body), {
    eventId: initial.attempts[0].eventId, comment,
    selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" },
  });
  await button(page, "Try again").press("Enter");
  const { attempts } = await state(page);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].body, attempts[1].body);
  await page.evaluate(() => window.selectionFixture.answer(1));
  await button(page, "Done").waitFor();
  await idle(page);
});

test("reject ambiguous targets at submission, keep detached on return, and stop on denial during handoff", async t => {
  const { page } = await open(t);
  await start(page);
  await button(page, search).click();
  await text(page).fill(comment);
  await page.evaluate(() => {
    const control = document.querySelector('[data-dearbuild-placement="studio.library.search"]')!;
    const duplicate = control.cloneNode(true) as HTMLElement;
    duplicate.hidden = true;
    control.after(duplicate);
    document.querySelector("textarea")!.form!.requestSubmit();
    duplicate.remove();
  });
  await button(page, "Choose a target").waitFor();
  assert.equal((await state(page)).attempts.length, 0);
  await button(page, "Choose a target").press("Enter");
  await button(page, search).waitFor();
  await page.evaluate(() => window.selectionFixture.deny());
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#application").evaluate((el: HTMLElement) => el.inert), false);
  assert.equal(await page.locator("textarea").count(), 0);
  await idle(page);
});

test("access loss aborts a pending save, clears private fields and ignores the receipt", async t => {
  const { page } = await open(t);
  await start(page);
  await button(page, header).press("Space");
  await text(page).fill(comment);
  await button(page, "Save comment").click();
  await page.evaluate(() => {
    window.selectionFixture.deny();
    window.selectionFixture.answer(0);
  });
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(await page.locator("textarea,[data-review-marker]").count(), 0);
  const result = await state(page);
  assert.equal(result.attempts[0].aborted, true);
  assert.deepEqual(result.receipts, []);
  await idle(page);
  await button(page, "Add source").click();
  await page.getByRole("dialog", { name: "Add a source" }).waitFor();
});

test("area drag orders and bounds the corners and never activates the underlying controls", async t => {
  const { page } = await open(t);
  await start(page);
  await button(page, "Select area").click();
  await button(page, "Select area corners").waitFor();
  const frame = await page.locator("#library main").boundingBox();
  assert.ok(frame);
  const left = Math.ceil(frame.x + 10), top = Math.ceil(frame.y + 10);
  const drag = async (x: number, y: number) => {
    await page.mouse.move(left + 180, top + 90);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
  };
  await drag(0, top);
  await drag(left, top + 90);
  assert.equal(await text(page).count(), 0);
  await drag(left, top);
  await text(page).fill(comment);
  await button(page, "Save comment").click();
  const { attempts } = await state(page);
  const x = (n: number) => Math.round(1000 * (n - frame.x) / frame.width);
  const y = (n: number) => Math.round(1000 * (n - frame.y) / frame.height);
  assert.deepEqual(JSON.parse(attempts[0].body).selection, {
    kind: "region", frame: "library-root-v1", routeTemplate: "/studio/library", viewportClass: "wide",
    bounds: { left: x(left), top: y(top), right: x(left + 180), bottom: y(top + 90) },
  });
  await idle(page);
});

test("keyboard area becomes stale after content or viewport changes, even with the same route", async t => {
  const { page } = await open(t, 390);
  await render(page, { query: "SYNTHETIC_SEARCH", hits: true });
  await start(page);
  for (const reason of ["text", "resize"]) {
    await button(page, "Select area").press("Enter");
    await button(page, "Select area corners").waitFor();
    assert.equal(await focus(page), "Select area corners");
    for (const key of ["Enter", "ArrowRight", "Shift+ArrowDown", "Enter"]) await page.keyboard.press(key);
    await marker(page).waitFor();
    if (reason === "text") {
      await text(page).fill(comment);
      await page.locator("#library h1").evaluate(el => { el.textContent = "Different title"; });
    } else await page.setViewportSize({ width: 375, height: 844 });
    await button(page, "Choose a target").waitFor();
    assert.equal(await text(page).inputValue(), comment);
    assert.equal(await marker(page).count(), 0);
    await button(page, "Choose a target").click();
  }
  await button(page, "Whole page").click();
  assert.equal(await text(page).inputValue(), comment);
  await page.keyboard.press("Escape");
  await page.locator("#review button:focus").waitFor();
  await idle(page);
});

test("ignore hidden, covered and wrong-view controls, cancel with Escape and restore normal interaction", async t => {
  const { page } = await open(t);
  await start(page);
  await page.evaluate(() => {
    const [first, second] = document.querySelectorAll<HTMLElement>("[data-dearbuild-placement]");
    first.style.visibility = "hidden";
    const cover = document.createElement("div");
    const box = second.getBoundingClientRect();
    cover.style.cssText = `position:fixed;inset:${box.y}px auto auto ${box.x}px;width:${box.width}px;height:${box.height}px;z-index:10`;
    second.after(cover);
  });
  await button(page, header).waitFor({ state: "hidden" });
  assert.equal(await button(page, search).count(), 0);
  await page.evaluate(() => window.selectionFixture.trends(true));
  await button(page, "Whole page").waitFor({ state: "hidden" });
  assert.equal(await button(page, empty).count(), 0);
  await page.keyboard.press("Escape");
  await page.locator("#review button:focus").waitFor();
  assert.equal(await page.locator("#application").evaluate((el: HTMLElement) => el.inert), false);
  await idle(page);
});

test("touch area cancellation, a second drag and a route change before Save", async t => {
  const { page } = await open(t, 390);
  await start(page);
  await button(page, "Select area").tap();
  const client = await page.context().newCDPSession(page);
  const drag = async (cancel: boolean) => {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 30, y: 30 }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 170, y: 140 }] });
    await client.send("Input.dispatchTouchEvent", { type: cancel ? "touchCancel" : "touchEnd", touchPoints: [] });
  };
  await drag(true);
  await button(page, "Select area corners").waitFor();
  await drag(false);
  await marker(page).waitFor();
  await text(page).fill(comment);
  await page.evaluate(() => {
    history.replaceState(null, "", "/studio");
    document.querySelector("textarea")!.form!.requestSubmit();
  });
  await button(page, "Choose a target").waitFor();
  assert.equal((await state(page)).attempts.length, 0);
  assert.equal(await text(page).inputValue(), comment);
  await idle(page);
});

test("preexisting denial leaves the Library usable without any review UI", async t => {
  const { page } = await open(t);
  await page.evaluate(() => window.selectionFixture.deny());
  await button(page, "Review").click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.locator("#application").evaluate((el: HTMLElement) => el.inert), false);
  assert.equal((await state(page)).attempts.length, 0);
  await button(page, "Add your first source").click();
  await page.getByRole("dialog", { name: "Add a source" }).waitFor();
});
