import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { launchHeader } from "../../lib/auth/dearbuild-review-http";
import { endpoint, origin } from "../../lib/build/review-authority.test.fixture";
import { barrier, browserFixture, button, denied, sends } from "./browser.fixture";
import { blue, reportHeader } from "./server.fixture";

test("first-party report, frozen retry and private owner history", { timeout: 60000 }, async t => {
  const f = await browserFixture(t);
  for (const host of ["opener", "Library"]) {
    await t.test(host + " replacement during the final Check stops submission", async t => {
      const draft = await f.edit();
      const check = barrier(t);
      f.hooks.check = check.hold;
      await draft.save();
      await check.reached;
      if (host === "opener") await draft.opener.goto(origin + "/dearbuild");
      else await draft.tab.evaluate(() => {
        const original = document.body.dataset.render;
        document.body.dataset.render = "replacement";
        document.body.dataset.render = original;
      });
      check.release();
      await draft.tab.getByText(/Review stopped/).waitFor();
      delete f.hooks.check;
      assert.equal(sends(draft.tab), 0);
      assert.equal(f.wire.length, 0);
    });
  }
  const other = await f.edit();
  const second = f.checks.at(-1)!;
  const draft = await f.edit();
  const tab = draft.tab;
  const intercepted = barrier(t);
  f.hooks.before = intercepted.hold;
  f.hooks.drop = true;
  const before = f.checks.length;
  const exchange = f.exchanges.at(-1)!;
  await draft.save();
  await intercepted.reached;
  assert.equal(f.checks.length, before + 1);
  const first = f.wire[0];
  const { headers, bytes } = first;
  const report = headers[reportHeader];
  assert.ok(/^library-save-v1:[0-9a-f]{64}$/.test(report));
  const exchangeSelector = exchange[launchHeader];
  assert.ok(headers[launchHeader] === exchangeSelector);
  assert.ok(headers["x-dearbuild-review-proof"] === exchange["x-dearbuild-review-proof"]);
  assert.ok(report === "library-save-v1:" + createHash("sha256")
    .update("library-save-v1:" + exchangeSelector + ":").update(bytes).digest("hex"));
  await t.test("current handler refuses the report and no variant can insert before the original", async () => {
    await denied(f.original(first));
    const without = { ...headers };
    delete without[reportHeader];
    await denied(f.proposed({ headers: without, bytes }));
    const changed = (patch: Record<string, string>) => f.proposed({ headers: { ...headers, ...patch }, bytes });
    for (const bad of ["", report.replace("v1", "v2"), report + "," + report]) await denied(changed({ [reportHeader]: bad }));
    await denied(changed({ "x-dearbuild-review-capture": "1" }));
    const proof = "x-dearbuild-review-proof";
    assert.ok(second[launchHeader] !== headers[launchHeader] && headers.cookie.includes(second[launchHeader]));
    // Both sessions are valid in this jar. Cross the entire report and body,
    // keeping the other tab's own matching proof, selector and session cookie.
    await denied(changed({ [launchHeader]: second[launchHeader], [proof]: second[proof] }));
    await denied(changed({ [proof]: second[proof] }));
    const sessionId = f.session.sessionId;
    f.session.sessionId = "different-signed-in-session";
    try { await denied(f.proposed(first)); }
    finally { f.session.sessionId = sessionId; }
    // Even a semantically identical reserialization differs from the original.
    await denied(f.proposed({ headers: { ...headers, "content-length": String(bytes.length + 1) },
      bytes: Buffer.concat([bytes, Buffer.from(" ")]) }));
    const original = JSON.parse(bytes.toString());
    for (const patch of [{ eventId: randomUUID() }, { comment: draft.comment.trim() }, { goal: "Changed" },
      { selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } }]) {
      const altered = Buffer.from(JSON.stringify({ ...original, ...patch }));
      await denied(f.proposed({ bytes: altered, headers: { ...headers, "content-length": String(altered.length) } }));
    }
    assert.equal(await f.db.buildReviewNote.count(), 0);
  });
  intercepted.release();
  const again = button(tab, "Try again");
  await again.waitFor();
  await tab.getByText("Could not confirm the save. Check Saved comments before you try again.").waitFor();
  assert.equal(await tab.getByText("Comment saved.").count(), 0);
  assert.equal(sends(tab), 1);
  assert.equal(await tab.getByRole("textbox", { name: "Comment" }).inputValue(), draft.comment);
  assert.equal(await tab.getByRole("textbox", { name: "Goal (optional)" }).inputValue(), draft.goal);
  const saved = await f.db.buildReviewNote.findFirstOrThrow();
  const copies = f.wire.length, checks = f.checks.length;
  assert.equal(await f.db.buildReviewNote.count(), 1);
  await again.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.form!.requestSubmit(button);
  });
  assert.equal(sends(tab), 1);
  assert.equal(f.checks.length, checks);
  f.hooks.drop = false;
  await again.press("Enter");
  await tab.getByText("Comment saved.").waitFor();
  assert.equal(sends(tab), 2);
  assert.equal(f.checks.length, checks + 1);
  assert.equal(f.wire.length, copies + 1);
  assert.ok(f.wire.every(copy => copy.bytes.equals(bytes) && copy.headers[reportHeader] === report));
  assert.equal(f.responses.length, f.wire.length);
  for (const response of f.responses) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await response.json(), { eventId: saved.eventId, recordedAt: saved.recordedAt.toISOString() });
  }
  t.diagnostic(`One Save reached the server ${copies} time(s). One explicit retry recovered its receipt.`);
  const ended = tab.waitForResponse(response => response.url() === endpoint && response.status() === 204);
  await button(tab, "Done").press("Enter");
  await ended;
  await denied(f.proposed(first));
  await other.tab.close();
  await f.verify(draft, blue.buildId);
});
