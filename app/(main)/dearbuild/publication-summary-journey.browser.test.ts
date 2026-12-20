import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { publicationHistory } from "@/lib/build/publication-summary-journey.test.fixture";
import type { PublicationEdition } from "@/lib/build/publication-summary-api";
import type {} from "./publication-summary.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const heading = "Compare source changes";
const origin = "https://publication-journey.fixture.invalid";
type History = Awaited<ReturnType<typeof publicationHistory>>;
type Reader = Awaited<ReturnType<History["connect"]>>;

async function openProduct(t: TestContext, history: History) {
  const bundle = await build({
    entryPoints: ["app/(main)/dearbuild/publication-summary.test.fixture.tsx"],
    bundle: true, write: false, metafile: true, jsx: "automatic", platform: "browser", format: "esm",
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
  });
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /@prisma|@clerk|server-only|publication-map|publication-summary-journey|release-impact|project-access|store\.ts/);
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = [globals.css, await readFile("components/form/tokens.css", "utf8"),
    await readFile("components/form/form.css", "utf8")].join("\n");
  const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
  const errors: string[] = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true,
    reducedMotion: "reduce", serviceWorkers: "block" });
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (route.request().method() === "GET") switch (route.request().url()) {
      case origin + "/dearbuild?reader": return route.fulfill({ contentType: "text/html", body:
        '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>',
      });
      case origin + "/fixture.js": return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
      case origin + "/fixture.css": return route.fulfill({ contentType: "text/css", body: css });
    }
    errors.push("Unexpected browser request");
    return route.abort();
  });
  await page.clock.install();
  const trigger = page.getByRole("button", { name: heading, exact: true });
  const dialog = page.getByRole("dialog", { name: heading });
  const select = dialog.getByRole("combobox", { name: "Edition" });
  const button = dialog.getByRole("button", { name: /^(Read|Refresh) comparison$/ });
  const requests = () => page.evaluate(() => window.publicationFixture.editions);
  let read: Reader;
  async function open() {
    read = await history.connect();
    await page.goto(origin + "/dearbuild?reader");
    await page.getByRole("button", { name: /Library search/ }).waitFor();
    await trigger.press("Enter");
    await select.waitFor();
    assert.deepEqual(await requests(), []);
  }

  async function start(edition?: PublicationEdition) {
    const previous = await requests();
    if (edition) await select.selectOption(edition);
    await button.press("Enter");
    await dialog.getByRole("status").filter({ hasText: "Reading comparison" }).waitFor();
    const calls = await requests();
    assert.deepEqual(calls, [...previous, edition ?? previous.at(-1)]);
    assert.equal(await dialog.locator("time, details").count(), 0);
    // The browser supplies only its selected edition. Pair selection and delay controls stay in Node.
    const index = previous.length;
    return {
      read: read.bind(null, calls[index]),
      async deliver(reply: Awaited<ReturnType<Reader>>) {
        history.checkPublic(JSON.stringify(reply));
        await page.evaluate(async ({ index, reply }) => {
          window.publicationFixture.settle(index, reply);
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, { index, reply });
        history.checkPublic(await page.content());
      },
    };
  }
  async function denied() {
    const alert = dialog.getByRole("alert").filter({ hasText: "Access to this comparison was denied." });
    await alert.waitFor();
    assert.equal(await alert.evaluate(node => node === document.activeElement), true);
    assert.equal(await dialog.locator("time, details, select").count(), 0);
    assert.equal(await button.count(), 0);
    assert.doesNotMatch(await page.content(), /Add source|Import video|Browse library|We could not compare/);
    const calls = await requests();
    await page.keyboard.press("Escape");
    await trigger.press("Enter");
    await alert.waitFor();
    assert.equal(await button.count(), 0);
    assert.deepEqual(await requests(), calls);
  }
  return { page, open, dialog, requests, start, denied };
}

test("Product reads retained observations after rollback", { skip: !bin, timeout: 90_000 }, async t => {
  const history = await publicationHistory(t, bin!);
  const { page, open, dialog, requests, start, denied } = await openProduct(t, history);
  const initial = history.state();
  const names = dialog.getByRole("list", { name: "Features with possible impact" }).locator("dl dd");
  const times = () => dialog.locator("time").evaluateAll(nodes => nodes.map(node => node.getAttribute("datetime")));

  await t.test("one identity keeps both names and a delayed Estio reply cannot replace Substo", async () => {
    await open();
    const earlier = await start("estio");
    const result = await earlier.read();
    assert.equal(result.kind, "summary");
    assert.doesNotMatch(JSON.stringify(result), /Browse library/);
    await earlier.deliver(result);
    await dialog.getByText("A source change could affect these features.").waitFor();
    assert.deepEqual(await names.allTextContents(), ["Add source", "Import video"]);
    assert.deepEqual(await times(), history.times.slice(0, 2));
    await dialog.getByText("The same feature had different names in these observations.").waitFor();
    await dialog.getByText("Page links and revisions").press("Enter");
    await dialog.getByText("Product revision 1").waitFor();
    await dialog.getByText("Product revision 2").waitFor();
    assert.equal(await dialog.getByText(/The page uses changed code.*An owner described/).count(), 2);
    await dialog.getByText(/Deployment, app behavior, and links at publication are unknown/).waitFor();
    assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);

    const refresh = await start();
    const delayed = await refresh.read();
    assert.equal(delayed.kind, "summary");
    const other = await start("substo");
    const independent = await other.read();
    assert.equal(independent.kind, "summary");
    assert.doesNotMatch(JSON.stringify(independent), /Add source|Import video/);
    await other.deliver(independent);
    assert.deepEqual(await names.allTextContents(), ["Browse library", "Browse library"]);
    await refresh.deliver(delayed);
    assert.deepEqual(await names.allTextContents(), ["Browse library", "Browse library"]);
    assert.doesNotMatch(await page.content(), /Add source|Import video/);
    assert.deepEqual(await requests(), ["estio", "estio", "substo"]);
    assert.equal(history.state(), initial);
  });

  await t.test("uncertain rollback links and a missing pair remain distinct from denial", async () => {
    await open();
    const rollback = await start("estio");
    await rollback.deliver(await rollback.read("rollback"));
    await dialog.getByText(/Some links are uncertain.*no supported feature links/).waitFor();
    assert.deepEqual(await times(), history.times.slice(1));
    assert.equal(await dialog.getByText("We could not confirm a page link or a feature name.").count(), 2);
    assert.equal(await names.count(), 0);
    const missing = await start();
    await missing.deliver(await missing.read("missing"));
    await dialog.getByText("We could not compare these observations.").waitFor();
    assert.equal(await dialog.locator("time, details, section, [role=alert]").count(), 0);
    assert.equal(history.state(), initial);
  });

  await t.test("role loss leaves an idle result visible until refresh checks the original operator", async () => {
    await open();
    const current = await start("estio");
    await current.deliver(await current.read());
    await dialog.getByText("Import video").waitFor();
    const calls = await requests();
    history.run(`UPDATE "User" SET "platformRole" = 'STANDARD'`);
    await page.clock.fastForward(60_000);
    assert.deepEqual(await requests(), calls);
    assert.deepEqual(await names.allTextContents(), ["Add source", "Import video"]);
    const refresh = await start();
    const reply = await refresh.read("original", async () => assert.fail("Revoked reader reached the summary"));
    assert.deepEqual(reply, { kind: "denied" });
    await refresh.deliver(reply);
    await denied();
    history.run(`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`);
    assert.equal(history.state(), initial);
  });

  await t.test("a replacement session vetoes an older successful read and clears the newer result", async () => {
    await open();
    const stale = await start("estio");
    const reply = await stale.read("original", async status => {
      assert.equal(status, "possible-impact");
      const latest = await start("substo");
      await latest.deliver(await latest.read());
      assert.deepEqual(await names.allTextContents(), ["Browse library", "Browse library"]);
      history.session.sessionId = "private-replacement";
    });
    assert.deepEqual(reply, { kind: "denied" });
    await stale.deliver(reply);
    await denied();
    assert.equal(history.state(), initial);
  });

  await t.test("revocation during a database wait converts a coalesced missing result to explicit denial", async () => {
    await open();
    const pending = await start("estio");
    let status: string | undefined;
    const reply = await history.blocked('SELECT id FROM "BuildRepository" FOR UPDATE',
      () => pending.read("original", async result => { status = result; }),
      async tx => { await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`; });
    assert.equal(status, "missing-comparison");
    assert.deepEqual(reply, { kind: "denied" });
    await pending.deliver(reply);
    await denied();
    assert.equal(history.state(), initial);
  });
});
