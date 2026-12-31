import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

test("Platform navigation keeps one current page, a safe exit and keyboard access at every size", async t => {
  const bundle = await build({
    bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import {createRoot} from "react-dom/client";
      import {PlatformNavigation} from "./app/(main)/platform/navigation";
      import {FormScope} from "./components/form/scope";
      createRoot(document.querySelector("#root")).render(
        <FormScope className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
          <PlatformNavigation/><main><button>Page action</button></main>
        </FormScope>);
    ` },
    plugins: [{ name: "fixture", setup(plugin) {
      plugin.onResolve({ filter: /^next\/navigation$/ }, ({ path }) => ({ path, namespace: "fixture" }));
      plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        contents: "export const usePathname = () => location.pathname, useSearchParams = () => new URLSearchParams(location.search);",
      }));
    } }],
  });
  const css = (await postcss([tailwindcss]).process(readFileSync("app/globals.css", "utf8"), { from: "app/globals.css" })).css
    + readFileSync("components/form/tokens.css", "utf8") + readFileSync("components/form/form.css", "utf8");
  const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
  t.after(() => browser.close());
  const tab = await browser.newPage();
  tab.setDefaultTimeout(5000);
  await tab.route("**/*", route => route.request().resourceType() === "document"
    ? route.fulfill({ contentType: "text/html", body: `<!doctype html><style>${css}</style><div id="root"></div><script>${bundle.outputFiles[0].text}</script>` })
    : route.abort());
  const root = "https://estio.test/platform";
  const nav = tab.getByRole("navigation", { name: "Platform" });
  const opener = tab.getByRole("button", { name: "Platform menu" });
  const link = (name: string) => nav.getByRole("link", { name, exact: true });
  const current = nav.locator('[aria-current="page"]');
  const dialog = tab.getByRole("dialog", { name: "Platform" });
  const labels = ["Back to app", "Overview", "Access requests", "Access settings", "Email & notifications", "System Health", "Backups & recovery", "DearBuild"];
  for (const width of [320, 390, 768, 1440]) {
    await tab.setViewportSize({ width, height: 640 });
    await tab.goto(root + "/access/settings?app=substo&location=private&q=secret#example");
    if (width < 1024) {
      await opener.press("Enter");
      await dialog.waitFor();
      for (let i = 0; i < 11; i++) {
        await tab.keyboard.press("Tab");
        assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
      }
      await tab.keyboard.press("Escape");
      await dialog.waitFor({state:"detached"});
      await tab.waitForFunction(() => document.activeElement?.textContent === "Platform menu");
      await opener.press("Space");
    }
    await nav.waitFor();
    assert.deepEqual(await nav.getByRole("link").allTextContents(), labels);
    assert.equal(await current.innerText(), "Access settings");
    assert.equal(await link("Access requests").getAttribute("href"), "/platform/access?realm=substo");
    assert.equal(await link("Overview").getAttribute("href"), "/platform?edition=substo");
    assert.equal(await link("DearBuild").getAttribute("href"), "/dearbuild");
    assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await link("Access requests").press("Enter");
    await tab.waitForURL(root + "/access?realm=substo");
    await dialog.waitFor({state:"detached"});
    if (width < 1024) await opener.click();
    assert.equal(await current.textContent(), "Access requests");
    assert.equal(await link("Email & notifications").getAttribute("href"), "/platform/notifications?app=substo");
    await tab.goBack();
    await dialog.waitFor({state:"detached"});
    assert.equal(new URL(tab.url()).hash, "#example");
  }
  await tab.reload();
  assert.equal(await current.textContent(), "Access settings");
  assert.equal(await link("Back to app").getAttribute("href"), "/admin");
  await tab.evaluate(() => sessionStorage.setItem("estio.settings.from", "studio"));
  await tab.goto(root + "?edition=invalid");
  await tab.waitForSelector('a[href="/studio"]');
  assert.equal(await current.textContent(), "Overview");
  assert.equal(await link("Access requests").getAttribute("href"), "/platform/access");
  await tab.evaluate(() => sessionStorage.setItem("estio.settings.from", "https://other.example"));
  await tab.reload();
  assert.equal(await link("Back to app").getAttribute("href"), "/admin");
  await tab.addInitScript(() => Object.defineProperty(window, "sessionStorage", { get() { throw Error("disabled"); } }));
  await tab.reload();
  assert.equal(await link("Back to app").getAttribute("href"), "/admin");
});
