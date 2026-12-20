import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import loadConfig from "tailwindcss/loadConfig";

export const documentUrl = "https://library.fixture.invalid/studio/library?ref=SYNTHETIC_QUERY";
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
const mocks: Record<string, string> = {
  "next/link": `import { createElement, forwardRef } from "react";
    export default forwardRef(function Link({ href, prefetch, ...props }, ref) {
      return createElement("a", { ...props, href, ref });
    });`,
  "next/navigation": `const router = {
    push(href) { window.libraryPinNavigation.push(href); },
    refresh() { throw new Error("Unexpected refresh"); },
  }; export function useRouter() { return router; }`,
  "../(tenant)/library/item-actions": `const deny = () => { throw new Error("Unexpected item action"); };
    export { deny as archiveLibraryItemAction, deny as deleteLibraryItemAction, deny as previewLibraryDeleteAction };`,
  "./video-destination-actions": `export function findVideoDestinations() { throw new Error("Unexpected destination action"); }`,
  "./knowledge-erasure-control": `export function KnowledgeErasureControl() { return null; }`,
};

type LibraryBrowserEntry = "library-pin" | "library-selection" | "library-reopen";

export async function libraryFixtureHtml(entry: LibraryBrowserEntry | "review-note-transport",
  overrides: Record<string, string> = {}) {
  const modules = { ...mocks, ...overrides };
  const [bundle, tokens, form, globals, picker] = await Promise.all([
    build({
      entryPoints: [`tests/dearbuild-picker/${entry}.test.fixture.tsx`],
      bundle: true, write: false, jsx: "automatic", platform: "browser",
      define: { "process.env.NODE_ENV": JSON.stringify("production"), "process.env": "{}" },
      plugins: [{
        name: "offline-library-boundaries",
        setup(plugin) {
          plugin.onResolve({ filter: /.*/ }, ({ path }) =>
            Object.hasOwn(modules, path) ? { path, namespace: "library-fixture" } : undefined);
          plugin.onLoad({ filter: /.*/, namespace: "library-fixture" }, ({ path }) =>
            ({ contents: modules[path], resolveDir: process.cwd(), loader: "js" }));
        },
      }],
    }),
    readFile("components/form/tokens.css", "utf8"),
    readFile("components/form/form.css", "utf8"),
    readFile("app/globals.css", "utf8"),
    readFile("tests/dearbuild-picker/picker.test.styles.css", "utf8"),
  ]);
  const config = loadConfig(resolve("tailwind.config.ts"));
  config.content = [
    "app/(main)/studio/_components/library-*.tsx",
    "app/(main)/studio/_components/video-destination-picker.tsx",
    "components/form/*.tsx",
    "components/dearbuild/*.tsx",
    "components/ui/{popover,sheet,dialog,tooltip}.tsx",
  ];
  const { css } = await postcss([tailwindcss(config)]).process(globals, { from: "app/globals.css" });
  return `<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>${tokens}${css}${form}${picker} #review { position: fixed; bottom: 0; left: 0; }</style>
    </head><body><aside id="review" aria-label="Review fixture"></aside><div id="library"></div>
    <script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script></body></html>`;
}

export function libraryBrowser(entry: LibraryBrowserEntry) {
  let browser: Browser | undefined;
  let html: string;

  before(async () => {
    html = await libraryFixtureHtml(entry);
    browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server"] });
  });
  after(async () => { await browser?.close(); });

  async function open(t: TestContext, width = 1280) {
    assert.ok(browser);
    const phone = width === 390;
    const context = await browser.newContext({
      viewport: { width, height: 844 }, isMobile: phone, hasTouch: phone, offline: true,
      serviceWorkers: "block", reducedMotion: "reduce",
    });
    const errors: string[] = [];
    const requests: string[] = [];
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    page.on("pageerror", error => errors.push(error.message));
    context.on("request", request => requests.push(`${request.method()} ${request.url()}`));
    await context.route("**/*", route => {
      const request = route.request();
      return request.method() === "GET" && request.resourceType() === "document" && request.url() === documentUrl
        ? route.fulfill({ contentType: "text/html", headers: { "content-security-policy": csp }, body: html })
        : route.abort();
    });
    let documentLoads = 1;
    t.after(async () => {
      const stored = await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]);
      await context.close();
      assert.deepEqual(stored, [0, 0, ""]);
      assert.deepEqual(errors, []);
      assert.deepEqual(requests, Array(documentLoads).fill(`GET ${documentUrl}`));
    });
    await page.goto(`${documentUrl}#SYNTHETIC_FRAGMENT`);
    assert.deepEqual(errors, [], "The Library fixture must initialize without page errors");
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    return {
      page,
      async reload() {
        documentLoads++;
        await page.reload();
      },
    };
  }

  return open;
}
