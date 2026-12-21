import type {} from "../dearbuild-ingress/delivery/reserved-host.fixture";
import assert from "node:assert/strict";
import test from "node:test";
import { barrier, browserFixture, button, sends } from "./browser.fixture";

test("only an explicit Save on the current reported selection can dispatch", { timeout: 60000 }, async t => {
  const f = await browserFixture(t);

  await t.test("synthetic Save, cancellation and tab exit send no draft", async () => {
    const { tab } = await f.edit();
    const before = f.checks.length;
    await button(tab, "Save comment").evaluate((button: HTMLButtonElement) => {
      button.click();
      button.form!.requestSubmit();
      button.form!.requestSubmit(button);
    });
    assert.equal(await tab.getByRole("textbox", { name: "Comment" }).isEditable(), true);
    await tab.keyboard.press("Escape");
    await tab.getByText(/Review stopped/).waitFor();
    assert.equal(sends(tab), 0);
    assert.equal(f.checks.length, before);
    const draft = await f.edit();
    await draft.tab.close();
    assert.equal(sends(draft.tab), 0);
  });

  await t.test("losing the target while hashing prevents even the final Check", async () => {
    const { tab, save } = await f.edit();
    const before = f.checks.length;
    // Delay the real digest result in this editor only. Do not retain its inputs.
    await tab.evaluate(() => {
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = async (...args) => {
        const hash = await digest(...args);
        document.body.dataset.hashing = "yes";
        await new Promise(resolve => document.addEventListener("release-hash", resolve, { once: true }));
        return hash;
      };
    });
    await save();
    await tab.locator("body[data-hashing]").waitFor();
    assert.equal(f.checks.length, before);
    await tab.evaluate(() => {
      document.querySelector<HTMLElement>('[data-dearbuild-placement="studio.library.add-source"]')!.hidden = true;
      document.dispatchEvent(new Event("release-hash"));
    });
    await tab.getByText(/The selection changed. The save could not be confirmed here/).waitFor();
    assert.equal(await button(tab, "Try again").count(), 0);
    assert.equal(f.checks.length, before);
    assert.equal(sends(tab), 0);
    await tab.close();
  });

  for (const change of ["view", "visibility", "access", "target"] as const) {
    await t.test(change + " loss during the final Check blocks Note", async t => {
      const { tab, save } = await f.edit();
      const check = barrier(t);
      f.hooks.check = check.hold;
      await save();
      await check.reached;
      await tab.evaluate(change => {
        if (change === "view") {
          const root = document.querySelector("main")!;
          root.dataset.libraryView = "channels";
          root.dataset.libraryView = "sources";
        } else if (change === "visibility") document.dispatchEvent(new Event("visibilitychange"));
        else if (change === "access") window.revoke();
        else document.querySelector('[data-dearbuild-placement="studio.library.add-source"]')!.remove();
      }, change);
      check.release();
      delete f.hooks.check;
      await tab.getByText(change === "target" ? /The selection changed/ : "Stopped").waitFor();
      assert.equal(sends(tab), 0);
      await tab.close();
    });
  }
  assert.equal(f.wire.length, 0);
  assert.equal(await f.db.buildReviewNote.count(), 0);

  await t.test("leaving the editor after dispatch stops the UI without cancelling the submitted Save", async t => {
    const { tab, save } = await f.edit();
    const commit = barrier(t);
    f.hooks.locked = commit.hold;
    const completion = Promise.race([
      tab.waitForEvent("requestfailed", r => r.headers()["x-dearbuild-review-action"] === "note").then(() => "cancelled"),
      tab.waitForResponse(r => r.request().headers()["x-dearbuild-review-action"] === "note").then(r => r.status()),
    ]);
    await save();
    await commit.reached;
    try {
      await tab.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await tab.getByText("Stopped").waitFor();
    } finally { commit.release(); }
    assert.equal(await completion, 200);
    assert.equal(sends(tab), 1);
    assert.equal(await f.db.buildReviewNote.count(), 1);
    assert.equal(await tab.getByText("Comment saved.").count(), 0);
    await tab.close();
  });
});
