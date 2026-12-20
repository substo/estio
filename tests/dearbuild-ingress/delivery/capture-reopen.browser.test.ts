import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Locator, type Page } from "playwright";
import { cookiePrefix } from "../../../lib/auth/dearbuild-review-http";
import { endpoint, locationId, origin } from "../../../lib/build/review-authority.test.fixture";
import { captureReopen, filing, library, memory, workspace } from "./capture-reopen.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const header = '[data-dearbuild-placement="studio.library.add-source"]';
const button = (tab: Page, name: string) => tab.getByRole("button", { name, exact: true });
const focused = (locator: Locator) => locator.evaluate(el => document.activeElement === el);
const startup = ["begin", "form", "collect", "issue", "exchange", "check"];
const history = ["recent-review-notes", "read-review-note"];
const locate = [...startup, "read-review-note", "check", "read-review-note", "check"];

async function marked(tab: Page) {
  await tab.getByRole("dialog", { name: "Saved Library placement" }).getByText("Saved Library control marked.").waitFor();
  await tab.waitForFunction(header => {
    const target = document.querySelector(header);
    const rect = target?.getBoundingClientRect();
    const pin = target?.querySelector("[data-review-marker]")?.getBoundingClientRect();
    return rect && pin && pin.width > 0 && pin.height > 0 &&
      Math.abs(pin.x + pin.width / 2 - rect.x - rect.width / 2) < 1 &&
      Math.abs(pin.y + pin.height / 2 - rect.y - rect.height / 2) < 1;
  }, header);
  assert.equal(await tab.locator("[data-review-marker]").count(), 1);
  assert.equal(await tab.locator("textarea").count(), 0);
}

async function disposed(tab: Page) {
  await tab.waitForFunction(() => document.title === "Disposed" &&
    !document.querySelector('[data-review-marker], [role="dialog"], [inert]'));
}

test("capture Add source, End, reopen the original in Saved comments and locate its pin", { skip: !bin }, async t => {
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const fixture = await captureReopen(t, bin!);
  const { db, expected, actions, failures, privateData, draft } = fixture;
  const product = () => Promise.all([db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany({ orderBy: { id: "asc" } }), db.buildControl.findMany()]);
  const before = await product();
  assert.equal(await db.buildReviewNote.count(), 0);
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
  await owner.addInitScript(selection => {
    const send = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function(value, options?: StructuredSerializeOptions | Transferable[]) {
      if (typeof value === "string" && !/^(?:[a-f0-9]{64}|[a-f0-9]{32})$/.test(value))
        throw new Error("Unexpected port message");
      if (value && typeof value === "object") {
        if (JSON.stringify(value) !== selection) throw new Error("Unexpected port payload");
        document.body.dataset.transfers = String(1 + Number(document.body.dataset.transfers || 0));
      }
      Reflect.apply(send, this, [value, options]);
    };
  }, JSON.stringify(expected.selection));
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
    assert.ok(await focused(tab.locator("#status")));
    await privateLibrary(tab);
  }

  await owner.goto(origin + workspace);
  await press("Saved comments");
  await owner.getByText("You have no saved comments for Studio Library.").waitFor();
  await owner.keyboard.press("Escape");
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
  await press("Review filing");
  const reason = owner.getByRole("textbox", { name: "Why (optional)" });
  await reason.fill(draft);
  const tab = await launch("Locate in Library");
  assert.notEqual(tab, capture);
  await marked(tab);
  await privateLibrary(tab);
  assert.equal(await transfers(), 1);
  assert.ok(await focused(owner.getByRole("group", { name: /Sent the saved selection/ })));
  await tab.locator(header).evaluate(el => {
    const label = Array.from(el.childNodes).find(node => node.nodeType === Node.TEXT_NODE && node.textContent?.includes("Add source"));
    if (!label) throw new Error("Missing button label");
    label.textContent = "Import a video or file";
  });
  await tab.setViewportSize({ width: 390, height: 844 });
  await marked(tab);
  assert.equal(await tab.locator(header).getAttribute("data-dearbuild-placement"), expected.selection.placement.key);
  await reason.focus();
  await exit(tab);
  await owner.getByText(/attempt ended after sending/).waitFor();
  assert.equal(await reason.inputValue(), draft);
  assert.ok(await focused(reason));
  assert.deepEqual(actions.slice(first), [...history, "review", ...locate, "end"]);
  assert.equal(await db.buildReviewTicket.count(), 0);
  await press("Back to recent comments");
  assert.ok(await focused(row));
  await owner.keyboard.press("Escape");
  await owner.waitForFunction(() => document.activeElement?.textContent === "Saved comments");

  // A stale successful history response must not deliver to a superseded tab.
  await original();
  const pending = fixture.holdNextDetail();
  const stale = await launch("Locate in Library");
  await pending.started;
  await press("Back to recent comments");
  await disposed(stale);
  await row.press("Enter");
  const current = await launch("Locate in Library");
  await marked(current);
  pending.release();
  await privateLibrary(stale);
  assert.equal(await stale.locator("[data-review-marker]").count(), 0);
  assert.equal(await transfers(), 2);

  // The detached result belongs to this original for the entire owner document.
  for (const defect of ["missing", "ambiguous"]) {
    let receiver = current;
    if (defect === "ambiguous") {
      await owner.reload();
      await original();
      receiver = await launch("Locate in Library");
      await marked(receiver);
    }
    await privateLibrary(receiver);
    const restore = await receiver.locator(header).evaluateHandle((el, defect) => {
      if (defect === "missing") {
        const placeholder = document.createComment("Missing control");
        el.replaceWith(placeholder);
        return () => placeholder.replaceWith(el);
      }
      const duplicate = el.cloneNode(false) as HTMLButtonElement;
      el.after(duplicate);
      return () => duplicate.remove();
    }, defect);
    await receiver.getByText(/Reattachment required/).waitFor();
    await owner.getByText(/needs reattachment/).waitFor();
    await restore.evaluate(undo => undo());
    await restore.dispose();
    await receiver.setViewportSize({ width: 960, height: 844 });
    assert.equal(await receiver.locator(header).count(), 1);
    assert.equal(await receiver.locator("[data-review-marker]").count(), 0);
    await exit(receiver);
    await owner.keyboard.press("Escape");
    await owner.waitForFunction(() => document.activeElement?.textContent === "Saved comments");
    const start = actions.length;
    await original();
    await owner.getByText(/needs reattachment/).waitFor();
    assert.ok(await locateButton.isDisabled());
    assert.equal(await button(owner, "Prepare a new attempt").count(), 0);
    assert.deepEqual(actions.slice(start), history);
  }

  // Ordinary Saved comments can still read this original without a Locate capability.
  const ordinary = actions.length;
  fixture.ordinary(true);
  await owner.reload();
  await original();
  assert.equal(await locateButton.count(), 0);
  assert.equal(await owner.getByRole("region", { name: "Locate saved comment" }).count(), 0);
  await owner.goto(origin + library);
  await button(owner, "Add source").waitFor();
  assert.equal(await owner.locator("[data-review-marker], #status").count(), 0);
  assert.deepEqual(actions.slice(ordinary), history);
  fixture.ordinary(false);
  await owner.goto(origin + workspace);
  await original();
  const last = await launch("Locate in Library");
  await marked(last);
  await privateLibrary(last);
  fixture.revoke();
  await owner.evaluate(() => { window.revalidate(true); window.revalidate(false); });
  await owner.getByRole("heading", { name: "DearBuild access denied" }).waitFor();
  await disposed(last);
  assert.ok(!privateData.test(await owner.content()));
  assert.equal(await transfers(), 1);
  assert.equal(actions.at(-1), "read-review-note");

  assert.equal(fixture.renders.size, 6);
  assert.equal(actions.filter(a => a === "note").length, 1);
  assert.deepEqual(await db.buildReviewNote.findMany(), [saved]);
  assert.deepEqual(await product(), before);
  assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildMemoryEvent.count(),
    db.buildReviewNoteAssociation.count(), db.buildReviewGuidanceConsent.count(), db.buildRoutingInbox.count(),
    db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count(), db.buildReviewGuidanceReview.count(),
    db.buildGuidancePermit.count()]), Array(10).fill(0));
  assert.deepEqual(failures, []);
  assert.equal(network.mock.callCount(), 0);
});
