import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { BrowserContext, Page } from "playwright";
import type { fixture, Reply } from "./runtime.fixture";
import { hash } from "./store.fixture";

type Input = "Enter" | "Space" | "pointer" | "held pointer";
type Request = { action: string; headers: Record<string, string>; body: Buffer; status?: number };
type Send = Awaited<ReturnType<typeof fixture>>;
export type Probe = {
  calls: Request[];
  before?: (call: Request) => Promise<void>;
  after?: (call: Request, response: Reply) => Promise<void>;
};
const workspace = "https://estio.co/dearbuild", library = "https://estio.co/studio/library";

async function opener(context: BrowserContext) {
  const page = await context.newPage();
  await page.goto(workspace);
  await page.waitForSelector("#reserved:enabled");
  return page;
}

async function activate(page: Page, input: Input) {
  await page.bringToFront();
  const button = page.getByRole("button", { name: "Open review" });
  await page.waitForSelector("#reserved:enabled");
  if (input === "held pointer") await button.click({ delay: 80 });
  else if (input === "pointer") await button.click();
  else {
    await button.focus();
    await page.keyboard.press(input);
  }
}

async function popup(page: Page, input: Input) {
  const [tab] = await Promise.all([page.waitForEvent("popup"), activate(page, input)]);
  return tab;
}

async function checked(tab: Page, probe: Probe) {
  try {
    await tab.waitForURL(library, { timeout: 3000 });
    assert.ok(await tab.locator("main").getAttribute("data-render"), "No reserved render");
    await tab.waitForFunction(() => document.title === "Checked" && !window.name);
  } catch {
    // Only protocol stages and status codes. Never dump a failing request.
    assert.fail("Launch stopped at " + probe.calls.map(c => c.action + "/" + c.status).join(", "));
  }
}

export async function accessible(t: TestContext, context: BrowserContext, probe: Probe, send: Send,
  inspect: (page: Page) => Promise<void>) {
  const ids = new Set<string>();
  const calls = probe.calls;
  for (const input of ["Enter", "Space", "pointer", "held pointer"] as const) {
    await t.test("six consecutive native launches from one opener via " + input, async () => {
      await context.clearCookies({ name: /^__Secure-DearBuild-Review-/ });
      const page = await opener(context);
      let absent = 0;
      for (let i = 0; i < 6; i++) {
        calls.length = 0;
        const tab = await popup(page, input);
        await checked(tab, probe);
        assert.deepEqual(calls.map(c => c.action), ["begin", "form", "collect", "issue", "exchange", "check"]);
        assert.deepEqual(calls.map(c => c.status), [204, 200, 200, 204, 204, 204]);
        const [begin, form, collect] = calls;
        const [id, seed] = collect.body.toString().split(":");
        assert.ok(!ids.has(id) && id === await tab.locator("main").getAttribute("data-render"));
        ids.add(id);
        const commitment = hash("library-v1:" + seed);
        assert.ok(begin.body.toString() === "library-v1:" + commitment);
        assert.ok(form.body.toString() === "reserved=" + commitment + "\r\n");
        if (!form.headers["sec-fetch-user"]) absent++;
        await inspect(tab);
        await tab.close();
      }
      t.diagnostic(input + " forms without Sec-Fetch-User: " + absent + "/6");
    });
  }
  await context.clearCookies({ name: /^__Secure-DearBuild-Review-/ });
  for (const swap of [false, true]) {
    await t.test(swap ? "swapped form targets cannot collect either render" : "two concurrent reserved launches",
      { timeout: 15000 }, async () => {
        calls.length = 0;
        const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
        const stage = swap ? "form" : "collect";
        probe.before = async call => {
          if (call.action !== stage) return;
          const pair = calls.filter(c => c.action === stage);
          if (pair.length === 1) {
            held.resolve();
            await release.promise;
          } else {
            if (swap) {
              const copy = Buffer.from(pair[0].body);
              pair[1].body.copy(pair[0].body);
              copy.copy(pair[1].body);
            }
            release.resolve();
          }
        };
        try {
          const left = await popup(await opener(context), "Space");
          await held.promise;
          const right = await popup(await opener(context), "Enter");
          if (swap) {
            await Promise.all([left, right].map(tab => tab.waitForFunction(() => document.title === "Denied")));
            assert.deepEqual(calls.map(c => c.action).sort(), ["begin", "begin", "collect", "collect", "form", "form"]);
            assert.deepEqual(calls.filter(c => c.action === "collect").map(c => c.status), [403, 403]);
          } else {
            await Promise.all([left, right].map(tab => checked(tab, probe)));
            assert.equal(calls.filter(c => c.action === "check" && c.status === 204).length, 2);
            assert.notEqual(await left.locator("main").getAttribute("data-render"), await right.locator("main").getAttribute("data-render"));
          }
        } finally { release.resolve(); probe.before = undefined; }
      });
  }

  await t.test("synthetic click and blocked window do not reserve", async () => {
    calls.length = 0;
    const page = await opener(context);
    const count = context.pages().length;
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>("#reserved")!.click();
      window.open = () => null;
    });
    await activate(page, "Enter");
    await page.waitForSelector('#reserved[data-outcome="stopped"]:enabled');
    assert.equal(context.pages().length, count);
    assert.equal(calls.length, 0);
  });

  for (const reason of ["cancel", "opener", "popup", "changed blank", "rename", "escape", "close", "timeout"] as const) {
    await t.test("pending Begin stops on " + reason, { timeout: 12000 }, async () => {
      calls.length = 0;
      const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      const canceled = Promise.withResolvers<void>();
      const page = await opener(context);
      probe.after = async call => {
        if (call.action === "begin") { held.resolve(); await release.promise; }
        if (call.action === "cancel") canceled.resolve();
      };
      try {
        const tab = await popup(page, "Space");
        await held.promise;
        assert.equal(calls[0].status, 204);
        await tab.waitForURL("about:blank");
        if (reason === "cancel") await page.getByRole("button", { name: "Cancel" }).click();
        if (reason === "opener") await page.evaluate(() => {
          history.pushState(null, "", "#away");
          history.replaceState(null, "", "/dearbuild");
        });
        if (reason === "popup") await tab.goto(library);
        if (reason === "changed blank") {
          await tab.evaluate(() => { document.body.textContent = "Different content"; });
          release.resolve();
        }
        if (reason === "rename") {
          await tab.evaluate(() => { window.name = "different"; });
          release.resolve();
        }
        if (reason === "escape") await page.keyboard.press("Escape");
        if (reason === "close") await tab.close();
        await canceled.promise;
        release.resolve();
        await page.waitForSelector('#reserved[data-outcome="stopped"]');
        assert.deepEqual(calls.map(c => c.action), ["begin", "cancel"]);
        assert.ok(calls[1].status === 204 || (reason === "timeout" && calls[1].status === 403));
        assert.equal((await send("/api/build/review", "POST", calls[0].headers, calls[0].body)).status, 403);
        if (reason === "changed blank") {
          assert.equal(await tab.locator("body").innerText(), "Different content");
          await tab.close();
        }
        if (reason === "rename") {
          assert.equal(await tab.evaluate(() => window.name), "different");
          await tab.close();
        }
        if (reason === "popup") {
          assert.equal(await tab.locator("main").getAttribute("data-render"), null);
          await inspect(tab);
          await tab.close();
        }
      } finally {
        release.resolve();
        probe.after = undefined;
        await inspect(page);
        await page.close();
      }
    });
  }

  for (const change of ["login", "location", "generation", "publication"] as const) {
    await t.test("render denies a change to " + change + " after Begin", { timeout: 9000 }, async () => {
      calls.length = 0;
      const page = await opener(context);
      const canceled = Promise.withResolvers<void>();
      probe.after = async call => {
        if (call.action === "cancel") canceled.resolve();
        if (call.action !== "begin" || (change !== "login" && change !== "location")) return;
        const [name, value] = change === "login" ? ["login", "two"] : ["active_location_id", "beta"];
        await context.addCookies([{ name, value, url: workspace, secure: true, httpOnly: true }]);
      };
      probe.before = async call => {
        if (call.action !== "form") return;
        if (change === "generation") call.headers["fixture-generation"] = "yes";
        if (change === "publication") call.headers["fixture-republished"] = "yes";
      };
      try {
        const tab = await popup(page, "pointer");
        await tab.waitForURL(library);
        assert.equal(await tab.locator("main").getAttribute("data-render"), null);
        assert.equal(await tab.locator('script[src="/receiver.js"]').count(), 0);
        assert.deepEqual(calls.map(c => c.action), ["begin", "form"]);
        await inspect(tab);
        await tab.close();
        // Wait for this opener to observe the closure before changing the cookie jar.
        await canceled.promise;
        assert.deepEqual(calls.map(c => c.action), ["begin", "form", "cancel"]);
      } finally {
        probe.before = probe.after = undefined;
        await context.addCookies(Object.entries({ login: "one", active_location_id: "alpha" })
          .map(([name, value]) => ({ name, value, url: workspace, secure: true, httpOnly: true })));
      }
    });
  }
}
