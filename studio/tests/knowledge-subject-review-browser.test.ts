import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

test("the subject review toolbar works with keyboard and touch at the old boundary", { timeout: 45_000 }, async () => {
  const subject = "./app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]";
  const bundle = (await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { UpdateToolbar } from "${subject}/update-review";
      const position = Number(location.pathname.slice(1));
      createRoot(document.querySelector("#root")).render(
        <main className="studio-visual knowledge-subject knowledge-form">
          <UpdateToolbar locationId="fixture" exit="/0" position={position} total={position ? 205 : 0} history={false}
            previous={position > 1 ? "/" + (position - 1) : undefined}
            next={position > 0 && position < 205 ? "/" + (position + 1) : undefined} />
          <textarea aria-label="Edit draft" />
          <section aria-label="Update preview" data-review-command-pending={location.search === "?busy"}>Exact receipt {position}</section>
        </main>
      );
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "fixture-routing",
      setup(plugin) {
        const modules: Record<string, string> = {
          "next/navigation": `export const useRouter = () => ({
            push(href, options) { sessionStorage.setItem("scroll", String(options.scroll)); location.assign(href); }
          });`,
          "next/link": `import { createElement } from "react";
            export default function Link({ href, scroll, prefetch, ...props }) {
              return createElement("a", { href, ...props, "data-scroll": scroll, "data-prefetch": prefetch });
            }`,
          "../../_review/actions": "export const openBulkBatch = () => {}, sealBulkBatch = () => {}, submitUpdateCommand = () => {};",
          "../../_review/source-approval": "export const SourceApproval = () => null;",
          "../../_review/update-card": "export const UpdateCard = () => null;",
          "../../../../_components/knowledge-chat-panel": "export const useOptionalKnowledgeChatPanel = () => null;",
          "./inline-updates": "export const InlineUpdateCard = () => null;",
          "./v2-change-review": "export const V2ChangeReview = () => null;",
        };
        plugin.onResolve({ filter: /.*/ }, ({ path }) => path in modules ? { path, namespace: "fixture" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: modules[path], resolveDir: process.cwd() }));
      },
    }],
  })).outputFiles[0].text;
  const css = await readFile("app/(main)/studio/(tenant)/knowledge/knowledge-form.css", "utf8");
  const origin = "https://subject-review.fixture.invalid";
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route(`${origin}/**`, async route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/bundle.js") return route.fulfill({ contentType: "application/javascript", body: bundle });
      if (pathname === "/form.css") return route.fulfill({ contentType: "text/css", body: css });
      return route.fulfill({ contentType: "text/html", body: `
        <meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/form.css">
        <div id="root"></div><script src="/bundle.js"></script>
      ` });
    });

    await page.goto(`${origin}/200`);
    const status = page.getByRole("status");
    const toolbar = page.getByRole("group", { name: "Review" });
    const next = toolbar.getByRole("link", { name: "Next update" });
    await status.getByText("Review 200 of 205").waitFor();
    assert.equal(await next.getAttribute("href"), "/201");
    assert.equal(await next.getAttribute("data-prefetch"), "auto");
    assert.equal(await next.getAttribute("data-scroll"), "false");
    assert.ok(await toolbar.evaluate(node => node.scrollWidth <= node.clientWidth));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await page.getByRole("textbox", { name: "Edit draft" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(page.url(), `${origin}/200`);
    await next.focus();
    await page.keyboard.press("ArrowRight");
    await status.getByText("Review 201 of 205").waitFor();
    assert.equal(await page.evaluate(() => sessionStorage.getItem("scroll")), "false");
    await toolbar.getByRole("link", { name: "Previous update" }).focus();
    await page.keyboard.press("[");
    await status.getByText("Review 200 of 205").waitFor();
    await next.tap();
    await status.getByText("Review 201 of 205").waitFor();

    await page.goto(`${origin}/201?busy`);
    await next.focus();
    await page.keyboard.press("]");
    assert.equal(page.url(), `${origin}/201?busy`);
    await next.tap();
    assert.equal(page.url(), `${origin}/201?busy`);

    await page.goto(`${origin}/205`);
    await status.getByText("Review 205 of 205").waitFor();
    assert.ok(await toolbar.getByRole("button", { name: "Next update" }).isDisabled());
    await page.setViewportSize({ width: 1280, height: 800 });
    assert.ok(await toolbar.evaluate(node => node.scrollWidth <= node.clientWidth));
    await toolbar.getByRole("link", { name: "Close review" }).click();
    await status.getByText("Nothing waits for review").waitFor();
    assert.ok(await toolbar.getByRole("button", { name: "Previous update" }).isDisabled());
  } finally {
    await browser.close();
  }
});
