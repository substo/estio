import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

test("Studio editor saves a brief and blocks serially, respects conflicts and sends the selected text only", async () => {
  const script = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { ContentRecordForm } from "./app/(main)/studio/_components/content-record-form";
      import { FormScope } from "./components/form/scope";
      const root = createRoot(document.querySelector("#root"));
      globalThis.events = [];
      const record = { creation: {schema: 1, brief: "Initial brief"} };
      globalThis.mount = (details = false) => root.render(<FormScope theme="light">
        <ContentRecordForm locationId="test" recordId="draft" version={2} title="Test" payload={record}
          briefOpen visible={details ? "details" : "script"}
          onWriteScript={text => events.push(["write", text])}
          onAskAboutBlock={(span,label,button,prompt) => events.push(["selection", span.text, prompt])} />
      </FormScope>);
      mount();
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "fixture",
      setup(plugin) {
        const mocks: Record<string, string> = {
          "next/navigation": "export const useRouter = () => ({})",
          "next/link": "export default () => null",
          "../(tenant)/content/actions": `
            export function saveContentAction() { throw Error("Unexpected manual save") }
            export function regenerateBlockAudioAction() { throw Error("Unexpected audio request") }
            export async function autosaveBriefAction(l, id, v, text) {
              events.push(["brief", v, text]);
              if (text === "Pending") await new Promise(resolve => globalThis.resume = resolve);
              if (text === "Stale") return {ok:false, conflict:true, error:"Stale brief"};
              return {ok:true, version:v+1}
            }
            export async function autosaveScriptAction(l, id, v, json) {
              events.push(["blocks", v, JSON.parse(json).blocks.map(b => b.text)]);
              return {ok:true, version:v+1}
            }`,
        };
        plugin.onResolve({ filter: /.*/ }, ({ path }) => path in mocks ? { path, namespace: "fixture" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: mocks[path] }));
      },
    }],
  });
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = (await readFile("components/form/tokens.css", "utf8")) + globals.css + (await readFile("components/form/form.css", "utf8"));
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1280, 360, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: width < 400 });
      const errors: string[] = [];
      page.setDefaultTimeout(4500);
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", route => route.abort());
      await page.setContent('<main id="root"></main>');
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: script.outputFiles[0].text });
      const brief = page.getByRole("textbox", { name: "Script brief" });
      const write = page.getByRole("button", { name: "Write script" });
      const events = () => page.evaluate(() => (globalThis as any).events as unknown[][]);
      const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "overflow at " + width);
      assert.equal(await brief.inputValue(), "Initial brief");
      await fits();
      await brief.fill("New brief");
      await write.click();
      await page.waitForFunction(() => (globalThis as any).events.length === 2);
      assert.deepEqual(await events(), [["brief", 2, "New brief"], ["write", "New brief"]]);
      await page.getByRole("button", { name: "Hide brief" }).click();
      await page.getByLabel("Start writing").fill("First 🎤 beat");
      const first = page.getByLabel("Narration 1", { exact: true });
      await first.press("End");
      await first.press("Enter");
      const second = page.getByLabel("Narration 2", { exact: true });
      await second.fill("Another line");
      await second.press("Alt+ArrowUp");
      assert.equal(await first.inputValue(), "Another line");
      await first.press("Home");
      await first.press("Shift+End");
      await page.getByRole("button", { name: "Simplify" }).click();
      await page.waitForFunction(() => (globalThis as any).events.at(-1)?.[0] === "selection");
      assert.deepEqual((await events()).at(-1)?.slice(0, 2), ["selection", "Another line"]);
      assert.deepEqual((await events()).filter(e => e[0] === "blocks").at(-1)?.[2], ["Another line", "First 🎤 beat"]);
      await page.getByLabel("Options for block 1").click();
      await page.getByText("Add speaker label", { exact: true }).first().click();
      await fits();
      if (width === 1280) {
        await page.getByRole("button", { name: /Drag to reorder Narration 1/ }).dragTo(second);
        assert.equal(await first.inputValue(), "First 🎤 beat");
      }
      await page.evaluate(() => (globalThis as any).mount(true));
      await page.getByLabel("Review status").selectOption("review");
      await page.getByText("Archive options", { exact: true }).click();
      assert.equal(await page.getByRole("button", { name: "Archive draft" }).isVisible(), true);
      await fits();
      await page.evaluate(() => (globalThis as any).mount(false));
      await page.getByRole("button", { name: "Edit brief" }).click();
      if (width === 1280) {
        await brief.fill("Pending");
        await page.waitForFunction(() => !!(globalThis as any).resume);
        await brief.fill("New brief");
        await page.evaluate(() => (globalThis as any).resume());
        await page.waitForFunction(() => (globalThis as any).events.at(-1)?.[2] === "New brief");
      }
      await brief.fill("Stale");
      await write.click();
      await page.getByText("Stale brief").waitFor();
      assert.equal((await events()).filter(e => e[0] === "write").length, 1);
      assert.equal(await brief.inputValue(), "Stale");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
