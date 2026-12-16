import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const origin = "https://remember.fixture.invalid";
const subject = "baffe3ca-f0b3-4f90-b2d0-999a9a9a9aab";
const destination = "caffe3ca-f0b3-4f90-b2d0-999a9a9a9aab";
const receipt = "daffe3ca-f0b3-4f90-b2d0-999a9a9a9aab";
const outline = "0affe3ca-f0b3-4f90-b2d0-999a9a9a9aab";
const synthesis = "1affe3ca-f0b3-4f90-b2d0-999a9a9a9aab";
const source = "2affe3ca-f0b3-4f90-b2d0-999a9a9a9aab";
const title = "Moisture check";
const path = "Seed library / " + "LongPath".repeat(18);

test("Remember previews only the selected concept and supports phone keyboard confirmation and replay", async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { SourceKnowledgeActions } from "./app/(main)/studio/_components/source-knowledge-actions";
      import { StudioTenantProvider } from "./app/(main)/studio/_components/studio-tenant-context";
      import { skewedVideoOutline } from "./studio/tests/video-knowledge-fixtures";
      import { videoTakeawaysView } from "./app/(main)/studio/_components/video-takeaways-view";
      import { FormScope } from "./components/form/scope";
      import { previewConcept } from "./video-remember-actions";
      const outline = skewedVideoOutline(${JSON.stringify(outline)});
      outline.synthesis = { status: "ready", rememberReadId: ${JSON.stringify(synthesis)}, result: {
        overview: { title: "Video overview", text: "An overview on display.", refs: [] },
        concepts: [previewConcept, { title: "Other concept", text: "Other concept text", refs: [], steps: [], details: [], kind: "idea" }],
        ideas: [{ title: "Creative suggestion", angle: "An unsaved direction", hook: "Alternate question", payoff: "A new scene", refs: [] }],
      }};
      const writable = !location.search.includes("private");
      createRoot(document.querySelector("#root")).render(<FormScope theme="light"><StudioTenantProvider locationId="fixture">
        <SourceKnowledgeActions evidence={{ source: { id: ${JSON.stringify(source)}, version: 3, title: "Orchard lesson" }, inputs: [] }}
          view={videoTakeawaysView(outline)} canStart canShare={writable} />
        <label>My notes<textarea defaultValue="Keep my notes" /></label>
        <button type="button">Compare whole video</button>
      </StudioTenantProvider></FormScope>);
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser",
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "remember-fixture-server-boundaries",
      setup(plugin) {
        const mocks: Record<string, string> = {
          "next/navigation": "export const useRouter = () => ({ refresh() {}, push() {} });",
          "next/link": 'import { createElement } from "react"; export default props => createElement("a", props);',
          "./video-destination-actions": `
            export async function findVideoDestinations(location, query, record) {
              if (location !== "fixture" || record !== null) throw new Error("Unexpected search scope");
              return { ok: true, data: ["", "seed"].includes(query) ? [{ id: ${JSON.stringify(destination)}, path: ${JSON.stringify(path)} }] : [] };
            }
          `,
          "./video-remember-actions": `
            const block = (title, text, refs) => ({ title, text, refs });
            export const previewConcept = {
              ...block(${JSON.stringify(title)}, "The gardener demonstrates a moisture check.", ["earlier", "later"]),
              kind: "method", steps: [block("Test the soil", "Check moisture first.", ["earlier"]), block("Adjust the interval", "Use the result.", ["later"])],
              details: [block("Rain exception", "Wait after rain unless the soil is dry.", ["later", "slide"])],
            };
            export const frameQuote = "On-screen notice: saturated soil requires a pause.";
            const evidence = [
              { ref: "earlier", title: "Orchard lesson", citation: { quote: "Test the café soil before watering.", type: "speech", start_sec: 1, end_sec: 5 } },
              { ref: "later", title: "Orchard lesson", citation: { quote: "After rain, wait unless the soil is dry.", type: "speech", start_sec: 120, end_sec: 126 } },
              { ref: "slide", title: "Orchard lesson", citation: { quote: frameQuote, type: "ocr", start_sec: 125, end_sec: 130 } },
            ];
            globalThis.previews = [];
            globalThis.submissions = [];
            export async function previewVideoConcept(location, input) {
              previews.push({ location, input });
              return { ok: true, data: { concept: previewConcept, evidence, token: "same-preview", path: ${JSON.stringify(path)} } };
            }
            export async function rememberVideoConcept(location, input, confirmation) {
              submissions.push({ location, input, confirmation });
              if (submissions.length === 1) return { ok:false, error: "Could not confirm the result. Try again.", status: 503 };
              return { ok: true, data: { state: "pending", path: ${JSON.stringify(path)}, subjectId: ${JSON.stringify(subject)}, receiptId: ${JSON.stringify(receipt)}, undone: false } };
            }
          `,
        };
        plugin.onResolve({ filter: /.*/ }, ({ path }) => path in mocks ? { path, namespace: "fixture" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: mocks[path], resolveDir: process.cwd() }));
      },
    }],
  });
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = (await readFile("components/form/tokens.css", "utf8")) + globals.css + (await readFile("components/form/form.css", "utf8"));
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const viewport of [{ width: 320, height: 640 }, { width: 360, height: 700 }, { width: 1280, height: 850 }]) {
      const phone = viewport.width < 400;
      const page = await browser.newPage({ viewport, hasTouch: phone, isMobile: phone, reducedMotion: "reduce" });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
        if (url.pathname === "/style.css") return route.fulfill({ contentType: "text/css", body: css });
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root" class="p-3"></div><script src="/fixture.js"></script>' });
      });
      page.setDefaultTimeout(7500);
      await page.goto(origin);
      const summary = page.locator("summary").filter({ hasText: title });
      await summary.focus({ timeout: 5000 }).catch(error => { throw new Error(errors.join("\n"), { cause: error }); });
      await page.keyboard.press("Enter");
      const trigger = page.getByRole("button", { name: `Remember in Knowledge: ${title}` });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const modal = page.getByRole("dialog", { name: "Remember in Knowledge" });
      const search = modal.getByRole("searchbox", { name: "Search subjects and topics" });
      await search.waitFor();
      assert.equal(await search.evaluate(node => document.activeElement === node), true);
      await search.fill("unknown");
      await modal.getByText("No matching paths.").waitFor();
      await search.fill("seed");
      await modal.getByRole("button", { name: path }).waitFor();
      await page.keyboard.press("Shift+Tab");
      assert.equal(await modal.getByRole("button", { name: "Close" }).evaluate(node => document.activeElement === node), true);
      await page.keyboard.press("Tab");
      assert.equal(await search.evaluate(node => document.activeElement === node), true);
      await page.keyboard.press("Escape");
      await modal.waitFor({ state: "hidden" });
      await trigger.and(page.locator(":focus")).waitFor();

      await page.keyboard.press("Enter");
      await search.waitFor();
      await modal.getByRole("button", { name: path }).waitFor();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      const previewHeading = modal.getByRole("heading", { name: title });
      await previewHeading.waitFor();
      await previewHeading.and(page.locator(":focus")).waitFor();
      assert.deepEqual(await modal.getByRole("list", { name: "Method steps" }).locator("li").allTextContents(),
        ["Test the soil Check moisture first. Evidence 1", "Adjust the interval Use the result. Evidence 2"]);
      await modal.getByText("Wait after rain unless the soil is dry.", { exact: false }).waitFor();
      assert.doesNotMatch(await modal.innerText(), /Other concept|Creative suggestion|Keep my notes/);
      assert.equal(await modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      const quotes = modal.getByText("Saved evidence (3)");
      await quotes.focus();
      await page.keyboard.press("Enter");
      await modal.getByText("Orchard lesson · On-screen text · 2:05–2:10").waitFor();
      await modal.getByText("Test the café soil before watering.").waitFor();
      const send = modal.getByRole("button", { name: "Send to Review" });
      await send.focus();
      await page.keyboard.press("Enter");
      await modal.getByRole("alert").waitFor();
      await page.keyboard.press("Enter");
      const review = modal.getByRole("link", { name: "Open Review" });
      await review.waitFor();
      assert.equal(await review.getAttribute("href"), `/studio/knowledge/subjects/${subject}?updates=1&update=${receipt}`);
      const calls = await page.evaluate(() => (globalThis as unknown as { previews: unknown[]; submissions: unknown[] }).submissions);
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[0], calls[1]);
      const input = { sourceId: source, outlineId: outline, synthesisId: synthesis, index: 0, destinationId: destination };
      assert.deepEqual(await page.evaluate(() => (globalThis as unknown as { previews: unknown[] }).previews), [{ location: "fixture", input }]);
      assert.doesNotMatch(JSON.stringify(calls), /Creative suggestion|Keep my notes|Moisture check/);
      await page.keyboard.press("Escape");
      await trigger.and(page.locator(":focus")).waitFor();
      await page.getByRole("button", { name: "Compare whole video" }).waitFor();
      assert.equal(await page.getByRole("textbox", { name: "My notes" }).inputValue(), "Keep my notes");
      await page.goto(origin + "/?private");
      await page.locator("summary").filter({ hasText: title }).click();
      assert.equal(await page.getByRole("button", { name: /Remember in Knowledge/ }).count(), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
