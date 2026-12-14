import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

test("coding grant settings support keyboard management, failure, rotation and revocation", { timeout: 45_000 }, async () => {
  const token = `estio_kr_${"a".repeat(64)}`;
  const replacement = `estio_kr_${"b".repeat(64)}`;
  const { outputFiles } = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { CodingReaderDialog } from "./app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/settings/coding-reader-settings";
      createRoot(document.querySelector("#root")).render(<CodingReaderDialog grant={null} refresh={() => {}}
        change={input => fetch("/change", { method: "POST", body: JSON.stringify(input) }).then(res => res.json())} />);
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "unmounted-router",
      setup(plugin) {
        plugin.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "export const useRouter = () => ({ refresh() {} });" }));
      },
    }],
  });
  const css = (await postcss([tailwindcss({ config: "tailwind.config.ts", content: [
    "./components/ui/{dialog,alert-dialog,button}.tsx", "./app/**/coding-reader-settings.tsx",
  ] })]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" })).css;
  const origin = "https://coding-reader.fixture.invalid";
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const grant = { id: "first", revokedAt: null, expiresAt: new Date(Date.now() + 86_400_000).toISOString() };
    let failed = false;
    let resumeIssue: (() => void) | undefined;
    const issuePending = new Promise<void>(done => { resumeIssue = done; });
    const commands: string[] = [];
    await context.route(`${origin}/**`, async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/bundle.js") return route.fulfill({ contentType: "application/javascript", body: outputFiles[0].text });
      if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
      if (path === "/change") {
        const { action } = route.request().postDataJSON();
        commands.push(action);
        if (!failed) {
          failed = true;
          return route.fulfill({ json: { error: "The grant changed. Check its current state and try again." } });
        }
        if (action === "issue") {
          await issuePending;
          return route.fulfill({ json: { grant, token } });
        }
        if (action === "rotate") return route.fulfill({ json: { grant: { ...grant, id: "replacement" }, token: replacement } });
        return route.fulfill({ json: { grant: { ...grant, id: "replacement", revokedAt: new Date().toISOString() }, token: null } });
      }
      return route.fulfill({ contentType: "text/html", body: `
        <meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css">
        <main class="p-4"><div id="root"></div></main><script src="/bundle.js"></script>
      ` });
    });

    const page = await context.newPage();
    await page.goto(origin);
    const trigger = page.getByRole("button", { name: "Manage access" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.getByText("No active grant.").waitFor();
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const create = dialog.getByRole("button", { name: "Create grant" });
    assert.ok(await create.evaluate(node => node === document.activeElement));
    await page.keyboard.press("Shift+Tab");
    assert.ok(await dialog.getByRole("button", { name: "Close" }).evaluate(node => node === document.activeElement));
    await page.keyboard.press("Tab");
    assert.ok(await create.evaluate(node => node === document.activeElement));
    await page.keyboard.press("Enter");
    await dialog.getByRole("alert").getByText(/The grant changed/).waitFor();
    await create.click();
    const creating = dialog.getByRole("button", { name: "Creating…" });
    await creating.waitFor();
    assert.ok(await creating.isDisabled());
    resumeIssue?.();
    const secret = dialog.getByLabel("Grant token");
    await secret.waitFor();
    assert.ok(await secret.inputValue() === token);
    assert.equal(await secret.getAttribute("type"), "password");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.textContent === "Manage access");
    await trigger.click();
    assert.equal(await secret.count(), 0);

    await dialog.getByRole("button", { name: "Rotate token" }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("heading", { name: "Rotate the token?" }).waitFor();
    const cancel = confirm.getByRole("button", { name: "Cancel" });
    assert.ok(await cancel.evaluate(node => node === document.activeElement));
    await page.keyboard.press("Escape");
    assert.equal(commands.length, 2);
    await dialog.getByRole("button", { name: "Rotate token" }).click();
    await confirm.getByRole("button", { name: "Rotate token" }).click();
    await secret.waitFor();
    assert.ok(await secret.inputValue() === replacement);

    await page.setViewportSize({ width: 1280, height: 800 });
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
    await dialog.getByRole("button", { name: "Revoke access" }).click();
    await confirm.getByRole("heading", { name: "Revoke coding agent access?" }).waitFor();
    await confirm.getByRole("button", { name: "Revoke access" }).click();
    await dialog.getByText("Access revoked.").waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent === "Create grant");
    assert.equal(await secret.count(), 0);
    assert.deepEqual(commands, ["issue", "issue", "rotate", "revoke"]);
    assert.equal(page.url(), origin + "/");
  } finally {
    await browser.close();
  }
});
