import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const origin = "https://video-destination.fixture.invalid";
const path = "Seed library / Warehouse / Cabinets";
const otherPath = "Seed library / Shop / Cabinets";
const longPath = "Seed library / " + "LongPath".repeat(20);

test("the Library picker and allowance renewal require confirmation at desktop and phone widths", async () => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { LibraryAddDialog } from "./app/(main)/studio/_components/library-add-dialog";
      import { AddVideoToKnowledge, VideoDestinationLinks } from "./app/(main)/studio/_components/source-video-destinations";
      const destination = { id: "fixture-binding", subjectId: "subject", topicId: "topic",
        path: "Seed library / Warehouse / " + "LongPath".repeat(20), current: true, stopped: false, canStop: false,
        status: "failed", wait: null,
        allowance: { jobId: "fixture-job", version: "a".repeat(64), maxTokens: 500000, maxMs: 600000 } };
      createRoot(document.querySelector("main")).render(<><AddVideoToKnowledge locationId="fixture" recordId="fixture-video" />
        <LibraryAddDialog locationId="fixture" />
        <VideoDestinationLinks locationId="fixture" recordId="fixture-video" links={[destination]} results={[]} canMutate={true} />
        <VideoDestinationLinks locationId="fixture" recordId="other-video" links={[destination]} results={[]} canMutate={false} /></>);
    `,
    },
    bundle: true, write: false, jsx: "automatic", platform: "browser",
    plugins: [{
      name: "video-destination-actions",
      setup(plugin) {
        const mocks: Record<string, string> = {
          "next/navigation": "export const useRouter = () => ({ refresh() {}, push() {} });",
          "next/link": 'import { createElement } from "react"; export default props => createElement("a", props);',
          "./video-destination-actions": `
            const id = "aaffe3ca-f0b3-4f90-b2d0-999a9a9a9aaa";
            const nested = { id, subjectId: id, path: ${JSON.stringify(path)}, name: "Cabinets", mode: "ask" };
            const other = { ...nested, id: "baffe3ca-f0b3-4f90-b2d0-999a9a9a9aab", path: ${JSON.stringify(otherPath)} };
            const long = { ...nested, id: "caffe3ca-f0b3-4f90-b2d0-999a9a9a9aac", path: ${JSON.stringify(longPath)} };
            globalThis.confirmations = [];
            export async function findVideoDestinations(location, query, record, duplicate) {
              if (query === "unavailable") return { ok:false, error: "Unavailable" };
              if (duplicate) return { ok: true, data: duplicate.name.toLowerCase() === "cabinets" ? [nested] : [] };
              return { ok:true, data: !query && record ? [{ ...other, suggested: true }] :
                [nested, other, long].filter(item => item.path.toLowerCase().includes(query.toLowerCase())) };
            }
            export async function saveVideoDestination(location, record, confirmation) {
              confirmations.push({ location, record, confirmation });
              return { ok: true, data: { state: "started", path: nested.path } };
            }
            export const removeVideoDestination = async () => ({ ok: true });
            globalThis.renewals = [];
            export async function renewVideoAllowance(...args) {
              renewals.push(args);
              if (renewals.length === 1) return { ok:false, error: "The result could not be confirmed." };
              return { ok:true };
            }
          `,
        };
        plugin.onResolve({ filter: /.*/ }, ({ path }) => path in mocks ? { path, namespace: "fixture" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: mocks[path], resolveDir: process.cwd() }));
      },
    }],
  });
  const css = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const formCss = await readFile("components/form/form.css", "utf8");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 667 }]) {
      const page = await browser.newPage({ viewport });
      const errors: string[] = [];
      const imports: unknown[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        if (route.request().url().endsWith("/fixture.js")) return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
        if (route.request().url().endsWith("/style.css")) return route.fulfill({ contentType: "text/css", body: css.css + formCss });
        if (route.request().url().endsWith("/api/studio/library/import")) {
          imports.push(route.request().postDataJSON());
          return route.fulfill({ json: { recordId: "aaffe3ca-f0b3-4f90-b2d0-999a9a9a9aaa" } });
        }
        if (route.request().url() !== origin + "/") return route.abort();
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><main class="p-5 space-y-3"></main><script src="/fixture.js"></script>' });
      });
      await page.goto(origin);
      const add = page.getByRole("button", { name: "Add to Knowledge", exact: true });
      await add.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      const search = dialog.getByRole("searchbox", { name: "Search subjects and topics" });
      await search.waitFor();
      assert.equal(await search.evaluate(el => el === document.activeElement), true);
      await dialog.getByRole("button", { name: "Dismiss suggestion" }).click();
      await search.fill("unknown");
      await dialog.getByText("No matching paths.").waitFor();
      await search.fill("unavailable");
      await dialog.getByText("Destinations are unavailable.", { exact: false }).waitFor();
      await search.fill("cabinets");
      const result = dialog.getByRole("button", { name: path, exact: true });
      await result.waitFor();
      await dialog.getByRole("button", { name: otherPath, exact: true }).waitFor();
      await search.focus();
      await page.keyboard.press("Tab");
      assert.equal(await result.evaluate(el => el === document.activeElement), true);
      await page.keyboard.press("Enter");
      const confirm = dialog.getByRole("button", { name: `Compare and save in ${path}` });
      await confirm.waitFor();
      assert.equal(await page.evaluate(() => (globalThis as any).confirmations.length), 0);
      const box = await dialog.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width + 1 && box.height <= viewport.height);
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await add.evaluate(el => el === document.activeElement), true);
      assert.equal(await page.evaluate(() => (globalThis as any).confirmations.length), 0);
      await add.click();
      await search.fill("warehouse");
      await result.click();
      await dialog.getByText("Ask first. Changes wait for Review.").waitFor();
      await confirm.focus();
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => (globalThis as any).confirmations[0].confirmation.choice.expectedPath), path);

      await page.getByRole("button", { name: "Add source", exact: true }).click();
      await dialog.getByLabel("Source URL or @handle").fill("https://youtu.be/fixture0001");
      await dialog.getByRole("button", { name: "Save and add another" }).click();
      await dialog.getByText("Source saved.", { exact: false }).waitFor();
      assert.equal("videoDestination" in (imports[0] as object), false);
      await dialog.getByLabel("Source URL or @handle").fill("https://youtu.be/fixture0001");
      await dialog.getByRole("button", { name: "Choose Knowledge destination" }).click();
      await dialog.getByRole("searchbox").fill("longpath");
      await dialog.getByRole("button", { name: longPath, exact: true }).click();
      await dialog.getByRole("button", { name: `Choose ${longPath}`, exact: true }).click();
      const longSubmit = dialog.getByRole("button", { name: `Save and compare in ${longPath}` });
      assert.equal(await longSubmit.evaluate(el => el.classList.contains("fm-btn") && el.scrollWidth <= el.clientWidth + 1), true);
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await dialog.getByLabel("Source URL or @handle").fill("https://youtu.be/fixture0002");
      assert.equal(await longSubmit.count(), 0);
      await dialog.getByRole("button", { name: "Save and add another" }).waitFor();
      await dialog.getByRole("button", { name: "Choose Knowledge destination" }).click();
      await dialog.getByRole("button", { name: "New subject" }).click();
      await dialog.getByRole("textbox", { name: "Subject name" }).fill("Cabinets");
      await dialog.getByRole("button", { name: `Use ${path}` }).waitFor();
      await dialog.getByRole("textbox", { name: "Subject name" }).fill("Seed inventory");
      await dialog.getByRole("button", { name: "Choose Seed inventory" }).click();
      assert.equal(imports.length, 1);
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/studio/library/import")),
        dialog.getByRole("button", { name: "Save and compare in Seed inventory" }).evaluate(button => {
          const submitter = button as HTMLButtonElement;
          for (let attempt = 0; attempt < 2; attempt++) {
            submitter.form?.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter }));
          }
        }),
      ]);
      assert.equal(imports.length, 2);
      assert.deepEqual((imports[1] as { videoDestination: { choice: object } }).videoDestination.choice,
        { kind: "subject", name: "Seed inventory", template: "platform" });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.getByText("Run allowance exhausted. Completed sections are saved.").count(), 2);
      const renew = page.getByRole("button", { name: "Renew allowance", exact: true });
      assert.equal(await renew.count(), 1);
      await renew.focus();
      await page.keyboard.press("Enter");
      const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
      await cancel.waitFor();
      assert.equal(await cancel.evaluate(el => el === document.activeElement), true);
      const renewBox = await dialog.boundingBox();
      assert.ok(renewBox && renewBox.x >= 0 && renewBox.x + renewBox.width <= viewport.width + 1 && renewBox.height <= viewport.height);
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await dialog.getByText("Paid API allowance is zero.", { exact: false }).waitFor();
      for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
        await page.keyboard.press(key);
        assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await renew.evaluate(el => el === document.activeElement), true);
      assert.equal(await page.evaluate(() => (globalThis as any).renewals.length), 0);
      await page.keyboard.press("Enter");
      const authorize = dialog.getByRole("button", { name: "Authorize new allowance" });
      await authorize.focus();
      await page.keyboard.press("Enter");
      await dialog.getByRole("alert").getByText("The result could not be confirmed.").waitFor();
      await authorize.click();
      await dialog.waitFor({ state: "hidden" });
      await page.getByText("New allowance authorized.", { exact: false }).waitFor();
      const [first, retry] = await page.evaluate(() => (globalThis as any).renewals);
      assert.deepEqual(first, retry);
      assert.deepEqual(first.slice(0, 4), ["fixture", "fixture-video", "fixture-binding", "a".repeat(64)]);
      assert.equal(imports.length, 2);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
