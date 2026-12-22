import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { chromium, type Locator, type Page } from "playwright";
import { cookiePrefix } from "../../../lib/auth/dearbuild-review-http";
import { endpoint, locationId, origin } from "../../../lib/build/review-authority.test.fixture";
import { type captureReopen, filing, library, memory, workspace } from "./capture-reopen.fixture";

export const button = (tab: Page, name: string) => tab.getByRole("button", { name, exact: true });
export const focused = (locator: Locator) => locator.evaluate(el => document.activeElement === el);
export const startup = ["begin", "form", "collect", "issue", "exchange", "check"];

export async function disposed(tab: Page) {
  await tab.waitForFunction(() => (document.title === "Disposed" ||
    document.querySelector("[data-placement-tab] > [role=status]")?.textContent?.startsWith("Review stopped.")) &&
    !document.querySelector('[data-review-marker], [role="dialog"], [inert]'));
}

export async function saveAndReopen(t: TestContext, fixture: Awaited<ReturnType<typeof captureReopen>>, correctedKey?: string) {
  const { db, expected, actions, failures, privateData } = fixture;
  const browser = await chromium.launch({ channel: "chrome", proxy: { server: fixture.server }, args: [
    "--disable-gpu", "--disable-background-networking", "--disable-component-update",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  ] });
  t.after(() => browser.close());
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block",
    viewport: { width: 1280, height: 844 }, reducedMotion: "reduce" });
  context.setDefaultTimeout(7500);
  context.on("page", tab => {
    tab.on("pageerror", error => failures.push(error.name));
    tab.on("console", msg => { if (privateData.test(msg.text())) failures.push("private log"); });
    tab.on("request", req => {
      if ([origin + memory, origin + filing].includes(req.url()) && tab.url() !== origin + workspace)
        failures.push("owner request outside DearBuild");
    });
  });
  await context.addCookies([{ name: "active_location_id", value: locationId, url: origin, secure: true, httpOnly: true }]);
  await context.addInitScript(() => {
    window.addEventListener("message", event => {
      if (!event.source || event.source === window) return;
      const key = location.pathname === "/dearbuild" ? "hello" : "challenge";
      if (event.data?.type !== "dearbuild.library.v1" || Object.keys(event.data).length !== 2 ||
          !/^[a-f0-9]{64}$/.test(event.data[key])) throw new Error("Unexpected window message");
    });
  });
  const owner = await context.newPage();
  // Observe the real port. Only the exact saved selection may follow the handshake.
  await owner.addInitScript(selections => {
    const send = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function(value, options?: StructuredSerializeOptions | Transferable[]) {
      if (typeof value === "string" && !/^(?:[a-f0-9]{64}|[a-f0-9]{32})$/.test(value))
        throw new Error("Unexpected port message");
      if (value && typeof value === "object") {
        const sent = Number(document.body.dataset.transfers || 0);
        if (JSON.stringify(value) !== selections[selections.length === 1 ? 0 : sent]) throw new Error("Unexpected port payload");
        document.body.dataset.transfers = String(1 + sent);
      }
      Reflect.apply(send, this, [value, options]);
    };
  }, [JSON.stringify(expected.selection), ...(correctedKey ? [JSON.stringify({...expected.selection,
    placement:{...expected.selection.placement,key:correctedKey}})] : [])]);
  const transfers = () => owner.evaluate(() => Number(document.body.dataset.transfers || 0));
  const row = owner.getByRole("button", { name: /^Add source in the Library header/ });
  const locateButton = button(owner, "Locate in Library");
  const press = (name: string) => button(owner, name).press("Enter");
  async function launch(name: string) {
    await owner.getByRole("button", { name, exact: true, disabled: false }).waitFor();
    const [tab] = await Promise.all([owner.waitForEvent("popup"), press(name)]);
    await tab.waitForURL(origin + library);
    return tab;
  }
  async function original() {
    await press("Saved comments");
    await row.press("Enter");
    const text = (name: string) => owner.getByRole("heading", { name, exact: true }).locator("..").locator("p").textContent();
    assert.equal(await text("Original comment"), expected.comment);
    assert.equal(await text("Original goal"), expected.goal);
    assert.ok(await focused(button(owner, "Back to recent comments")));
  }
  async function privateLibrary(tab: Page) {
    assert.equal(tab.url(), origin + library);
    assert.ok(!privateData.test(await tab.content()));
    assert.ok(await tab.evaluate(async () => !window.name && !document.cookie && !sessionStorage.length &&
      !localStorage.length && !(await indexedDB.databases()).length && !(await caches.keys()).length));
  }
  async function exit(tab: Page, done = false) {
    const end = tab.waitForResponse(r => r.url() === endpoint && r.request().headers()["x-dearbuild-review-action"] === "end" && r.status() === 204);
    if (done) await button(tab, "Done").press("Enter");
    else await tab.keyboard.press("Escape");
    await end;
    await disposed(tab);
    assert.ok(await focused(tab.locator("#status, [data-placement-tab] > [role=status]")));
    await privateLibrary(tab);
  }

  await owner.goto(origin + workspace);
  await press("Saved comments");
  await owner.getByText("You have no saved comments for Studio Library.").waitFor();
  await owner.keyboard.press("Escape");
  // The dialog returns focus asynchronously. Wait for the keyboard handoff
  // before moving to Open Review, or Enter can reopen Saved comments.
  await owner.waitForFunction(() => document.activeElement?.textContent === "Saved comments");
  const capture = await launch("Open Review");
  await button(capture, "Add source in the Library header").press("Enter");
  await capture.getByRole("textbox", { name: "Comment" }).fill(expected.comment);
  await capture.getByRole("textbox", { name: "Goal (optional)" }).fill(expected.goal);
  await capture.evaluate(id => {
    const uuid = crypto.randomUUID.bind(crypto);
    crypto.randomUUID = () => { crypto.randomUUID = uuid; return id; };
  }, expected.eventId);
  assert.equal(await db.buildReviewNote.count(), 0);
  await button(capture, "Save comment").press("Enter");
  await capture.getByText("Comment saved.").waitFor();
  const saved = await db.buildReviewNote.findFirstOrThrow();
  assert.equal(saved.eventId, expected.eventId);
  assert.equal(saved.requestFingerprint, fixture.requestFingerprint);
  assert.equal(await capture.locator("#status").getAttribute("data-saved"), saved.recordedAt.toISOString());
  await exit(capture, true);
  assert.deepEqual(actions, ["recent-review-notes", ...startup, "check", "check", "check", "note", "end"]);
  assert.equal(await db.buildReviewTicket.count(), 0);
  assert.ok(!(await context.cookies(endpoint)).some(c => c.name.startsWith(cookiePrefix)));
  assert.equal(await transfers(), 0);

  const first = actions.length;
  await original();
  assert.deepEqual(failures, []);
  return { browser, capture, owner, saved, first, row, locateButton, launch, original, press, transfers, privateLibrary, exit };
}
