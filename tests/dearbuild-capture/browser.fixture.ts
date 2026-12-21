import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { chromium, type Page } from "playwright";
import { endpoint, origin } from "../../lib/build/review-authority.test.fixture";
import { isLibraryReviewEventId } from "../../lib/build/review-note";
import { reportHeader, serverFixture } from "./server.fixture";

export const button = (tab: Page, name: string) => tab.getByRole("button", { name, exact: true });
// Observe logical requests outside the page. Chrome can deliver one fetch
// more than once over TLS after a dropped reply. Count those copies separately.
const requests = new WeakMap<Page, number>();
export const sends = (tab: Page) => requests.get(tab) ?? 0;

export async function denied(response: Promise<Response>) {
  const result = await response;
  assert.equal(result.status, 403);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.equal(await result.text(), "");
}

export function barrier(t: TestContext) {
  const arrived = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  t.after(() => resume.resolve());
  return { reached: arrived.promise, release: resume.resolve, hold: async () => {
    arrived.resolve();
    await resume.promise;
  } };
}

export async function browserFixture(t: TestContext, client: "reported" | "observer" = "reported") {
  const server = await serverFixture(t, client);
  const browser = await chromium.launch({ channel: "chrome", proxy: { server: server.server }, args: [
    "--disable-gpu", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  ] });
  t.after(() => browser.close());
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block",
    viewport: { width: 1280, height: 844 }, reducedMotion: "reduce" });
  context.setDefaultTimeout(8000);
  const failures: string[] = [];
  context.on("page", tab => {
    tab.on("request", request => {
      const headers = request.headers();
      if (request.url() === endpoint && headers["x-dearbuild-review-action"] === "note") {
        requests.set(tab, sends(tab) + 1);
      } else if (reportHeader in headers) failures.push("report outside Note");
    });
    tab.on("pageerror", e => failures.push(e.name));
    tab.on("console", msg => { if (/private-|[a-f0-9]{32}|Café/.test(msg.text())) failures.push("private log"); });
  });
  t.after(() => assert.deepEqual(failures, []));
  await context.addCookies([{ name: "active_location_id", value: "private-location", url: origin, secure: true, httpOnly: true }]);
  async function edit() {
    const opener = await context.newPage();
    await opener.goto(origin + "/dearbuild");
    const trigger = button(opener, "Review Library");
    await opener.locator("button:enabled").waitFor();
    const [tab] = await Promise.all([opener.waitForEvent("popup"), trigger.press("Enter")]);
    const target = button(tab, "Add source in the Library header");
    await target.waitFor();
    // Only now choose the placement, words and goal. The editor owns its event ID.
    const rect = await target.boundingBox();
    assert.ok(rect && rect.width > 20 && rect.height > 20);
    const x = randomInt(Math.ceil(rect.x + 8), Math.floor(rect.x + rect.width - 8));
    const y = randomInt(Math.ceil(rect.y + 8), Math.floor(rect.y + rect.height - 8));
    const round = (n: number) => Math.round(n * 1000) / 1000;
    const selection = { kind: "element", placement: { key: "studio.library.add-source", version: 1,
      routeTemplate: "/studio/library", viewportClass: "wide",
      position: { x: round((x - rect.x) / rect.width), y: round((y - rect.y) / rect.height) } } };
    await tab.mouse.click(x, y);
    const comment = " Café 📝 " + randomUUID() + "\nKeep this space. ";
    const goal = " Compare “" + randomUUID() + "” ";
    await tab.getByRole("textbox", { name: "Comment" }).fill(comment);
    await tab.getByRole("textbox", { name: "Goal (optional)" }).fill(goal);
    const dialog = tab.getByRole("dialog", { name: "Library comment" });
    assert.equal(await dialog.getByText("Reviewer-reported", { exact: true }).count(), Number(client === "reported"));
    assert.equal(await button(tab, "Save comment").evaluate(element =>
      document.getElementById(element.getAttribute("aria-describedby") ?? "")?.textContent),
    client === "reported" ? "This selection comes from you. If you close the tab after you press Save, your comment may still be saved." : undefined);
    assert.equal(sends(tab), 0);
    return { opener, tab, comment, goal, selection, save: () => button(tab, "Save comment").click() };
  }
  async function verify(draft: Awaited<ReturnType<typeof edit>>, buildId: string) {
    const original = JSON.parse(server.wire.at(-1)!.bytes.toString("utf8"));
    assert.ok(isLibraryReviewEventId(original.eventId));
    assert.deepEqual(original, { eventId: original.eventId, comment: draft.comment, goal: draft.goal, selection: draft.selection });
    const row = await server.db.buildReviewNote.findFirstOrThrow();
    const recordedAt = row.recordedAt.toISOString();
    assert.deepEqual(await server.history(), { ...original, recordedAt, origin, environment: "production",
      edition: "estio", release: { revision: "a".repeat(40), buildId } });
  }
  return { ...server, edit, verify };
}
