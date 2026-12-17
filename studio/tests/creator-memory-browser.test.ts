import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

test("admin can review, edit and forget one note by keyboard, including after a conflicting save", async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { CreatorMemory } from "./app/(main)/studio/_components/creator-memory";
      createRoot(document.querySelector("#root")).render(<CreatorMemory locationId="fixture" locationName="Observatory"
        comment={{message:"We only open at night.", decisions:[], proposed:[{kind:"limit",text:"We only open at night."}]}} />);
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", define: { "process.env.NODE_ENV": JSON.stringify("production") },
  });
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = (await readFile("components/form/tokens.css", "utf8")) + globals.css + (await readFile("components/form/form.css", "utf8"));
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [360, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 720 } });
      page.setDefaultTimeout(4000);
      let writes = 0, version = 0;
      let notes: unknown[] = [];
      await page.route("**/*", async route => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (path === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text });
        if (path === "/style.css") return route.fulfill({ contentType: "text/css", body: css });
        if (path === "/studio/assistant/memory/api") {
          assert.equal(request.headers()["x-studio-tenant"], "fixture");
          if (request.method() === "POST") {
            writes++;
            const change = request.postDataJSON();
            assert.equal(change.version, version++);
            if (writes === 1) return route.fulfill({ status: 409, json: { error: "Another admin changed the notes." } });
            notes = change.action === "forget" ? [] : [{ kind: change.kind, text: change.text, id: "1" }];
          }
          return route.fulfill({ json: { version, notes } });
        }
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/fixture.js"></script>' });
      });
      await page.goto("https://memory.fixture.invalid");
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const open = button("Review suggested notes");
      await open.press("Enter");
      await page.getByText("No saved notes yet.").waitFor();
      await page.getByRole("button", { name: /We only open/ }).press("Enter");
      assert.equal(await page.getByRole("textbox").evaluate(el => el === document.activeElement), true);
      assert.equal(await page.getByRole("textbox").inputValue(), "We only open at night.");
      assert.equal(await page.getByRole("combobox").inputValue(), "limit");
      assert.equal(writes, 0);
      await button("Save for team").press("Enter");
      await button("Load latest notes").click();
      await button("Save for team").click();
      await button("Edit").click();
      await page.getByRole("textbox").fill("Weekend visits only");
      await button("Save changes").click();
      // The textarea already contains these words while the save is pending.
      // Wait for the saved note before navigating the list with the keyboard.
      await page.getByText("Weekend visits only", { exact: true }).and(page.locator("p")).waitFor();
      assert.ok(await page.getByRole("dialog").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      await button("Forget").press("Enter");
      await button("Confirm forget").press("Enter");
      await page.getByText("No saved notes yet.").waitFor();
      assert.equal(writes, 4);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement?.textContent === "Review suggested notes");
      await page.close();
    }
  } finally { await browser.close(); }
});
