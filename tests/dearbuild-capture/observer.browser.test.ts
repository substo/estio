import assert from "node:assert/strict";
import test from "node:test";
import { browserFixture, sends } from "./browser.fixture";
import { reportHeader } from "./server.fixture";

test("the observer client stays unlabelled and never retries in reported mode", async t => {
  const f = await browserFixture(t, "observer");
  const { tab, save } = await f.edit();
  await save();
  await tab.getByText("Stopped").waitFor();
  assert.equal(sends(tab), 1);
  assert.equal(f.wire.length, 1);
  assert.ok(!(reportHeader in f.wire[0].headers));
  assert.equal(f.responses[0].status, 403);
  assert.equal(await f.db.buildReviewNote.count(), 0);
});
