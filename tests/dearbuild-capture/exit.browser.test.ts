import assert from "node:assert/strict";
import test from "node:test";
import { barrier, browserFixture, denied } from "./browser.fixture";
import { blue, green } from "./server.fixture";

test("a switch races a Save in both lock orders", { timeout: 60000 }, async t => {
  const f = await browserFixture(t);
  await t.test("close gate first, reject the blocked Save and its replay after rollback", async () => {
    const draft = await f.edit();
    await f.publish(green, async () => {
      await draft.save();
      await f.waiting("app");
    });
    await draft.tab.getByText(/Review stopped/).waitFor();
    assert.equal(f.responses.length, 1);
    await denied(Promise.resolve(f.responses[0]));
    await denied(f.proposed(f.wire[0]));
    await f.publish(blue);
    await denied(f.proposed(f.wire[0]));
    assert.equal(await f.db.buildReviewNote.count(), 0);
  });

  await t.test("Save first, exit before commit, switch waits and owner recovers the original", async t => {
    const draft = await f.edit();
    const commit = barrier(t);
    const processed = Promise.withResolvers<void>();
    f.hooks.locked = commit.hold;
    f.hooks.done = processed.resolve;
    await draft.save();
    await commit.reached;
    const switching = f.publish(green);
    try {
      await f.waiting("operator");
      await draft.tab.close();
      assert.equal(draft.tab.isClosed(), true);
      assert.equal(await f.db.buildReviewNote.count(), 0);
      assert.equal(f.responses.length, 1);
    } finally { commit.release(); }
    await Promise.all([switching, processed.promise]);
    // The operator may close admission before the delivery recheck. Neither
    // response reaches the closed tab. History must resolve the outcome.
    assert.ok([200, 403].includes(f.responses[1].status));
    assert.equal(f.wire.length, 2);
    await denied(f.proposed(f.wire[1]));
    await f.verify(draft, blue.buildId);
  });
});
