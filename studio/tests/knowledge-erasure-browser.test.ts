import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

const origin = "https://erasure-screen.fixture.invalid";
const record = "0199ef62-2efe-7f66-8873-e332aba45f28";
const subject = "0199ef62-2efe-7f66-8873-e332aba45f29";
const draft = "studio:ask-draft:v1:fixture-user:fixture-location:subject:subject";
const otherDraft = "studio:ask-draft:v1:fixture-user:other-location:subject:subject";

test("privacy dialog keyboard flow and cross-tab reconnect use disposable browser fixtures", { timeout: 45_000 }, async () => {
  const bundle = (await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { useEffect, useState } from "react";
      import { KnowledgeErasureControl } from "./app/(main)/studio/_components/knowledge-erasure-control";
      import { KnowledgeErasureBrowser, useKnowledgeDraftsReady } from "./app/(main)/studio/_components/knowledge-erasure-browser";
      function Page() {
        const ready = useKnowledgeDraftsReady(), [draft, setDraft] = useState("");
        useEffect(() => {
          if (ready) setDraft(sessionStorage.getItem(${JSON.stringify(draft)}) ?? "");
        }, [ready]);
        return <><button type="button">Ordinary deletion</button><KnowledgeErasureControl
          locationId="fixture-location" kind="paste" originalId="${record}" name="Synthetic paste" />
          <p>{draft}</p><p>{window.initialEpoch === "0" ? "Synthetic old render" : "Fresh render"}</p></>;
      }
      createRoot(document.querySelector("#root")).render(<KnowledgeErasureBrowser owner={!location.search.includes("member")}
        scope={{ account: "fixture-account", app: "substo", userId: "fixture-user", locationId: "fixture-location", epoch: window.initialEpoch, watch: true }}>
        <Page />
      </KnowledgeErasureBrowser>);
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "disposable-actions",
      setup(plugin) {
        plugin.onResolve({ filter: /knowledge-erasure-actions$/ }, () => ({ path: "actions", namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: `
            async function call(path, body) {
              return fetch("/" + path, { method: "POST", body: JSON.stringify(body) }).then(res => res.json());
            }
            export const previewStudioErasure = (...args) => call("preview", args);
            export const submitStudioErasure = (...args) => call("submit", args);
            export const readStudioErasureStatus = (...args) => call("receipt", args);
            export const readStudioErasureBrowserEpoch = (...args) => call("epoch", args);
          `,
        }));
      },
    }],
  })).outputFiles[0].text;
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    let enabled = false;
    let stale = true;
    let busy = true;
    let unverified = true;
    let epoch = "0";
    const submitted: unknown[][] = [];
    await context.route(`${origin}/**`, async route => {
      const path = new URL(route.request().url()).pathname;
      const reply = (json: unknown) => route.fulfill({ json });
      if (path === "/preview") return reply(enabled ? { outcome: "preview", impact: {
        kind: "paste", originalId: record, version: 1, stamp: (stale ? "a" : "b").repeat(64),
        locationName: "Synthetic brand", subjects: [{ id: subject, name: "Synthetic subject" }], subjectIds: [subject], counts: { citation: stale ? 2 : 3 },
      } } : { outcome: "disabled" });
      if (path === "/submit") {
        submitted.push(route.request().postDataJSON());
        if (stale) { stale = false; return reply({ outcome: "stale" }); }
        if (busy) { busy = false; return reply({ outcome: "busy" }); }
        if (unverified) { unverified = false; return reply({ outcome: "unverified" }); }
        epoch = "next";
        return reply({ outcome: "accepted", requestId: record });
      }
      if (path === "/receipt") return reply(null);
      if (path === "/epoch") return reply({ account: "fixture-account", epoch });
      if (path === "/bundle.js") return route.fulfill({ contentType: "application/javascript", body: bundle });
      if (path === "/studio/bin") return route.fulfill({ contentType: "text/html", body: "<h1>Fixture receipt destination</h1>" });
      return route.fulfill({ contentType: "text/html", body: `
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <div id="root"></div><script>window.initialEpoch=${JSON.stringify(epoch)}</script><script src="/bundle.js"></script>
      ` });
    });

    const page = await context.newPage();
    await page.goto(origin);
    const trigger = page.getByRole("button", { name: "Privacy erasure for Synthetic paste" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("alert").getByText(/operator configures and verifies recovery/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Permanently erase private content" }).count(), 0);
    await page.keyboard.press("Escape");
    assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
    assert.equal(submitted.length, 0);

    const other = await context.newPage();
    await other.goto(`${origin}/?member`);
    await other.getByRole("button", { name: "Ordinary deletion" }).waitFor();
    assert.equal(await other.getByRole("button", { name: /Privacy erasure/ }).count(), 0);
    await other.evaluate(([key, unrelated]) => {
      sessionStorage.setItem(key, "Synthetic stale draft");
      sessionStorage.setItem(unrelated, "Independent draft");
    }, [draft, otherDraft]);
    await other.reload();
    await other.getByText("Synthetic stale draft").waitFor();
    // Simulate an offline tab that missed both broadcast mechanisms.
    await other.route(`${origin}/epoch`, route => route.abort());

    enabled = true;
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("alertdialog");
    await dialog.getByText("Synthetic subject").waitFor();
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    assert.equal(await cancel.evaluate(node => node === document.activeElement), true);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await dialog.getByRole("button", { name: "Permanently erase private content" })
      .evaluate(node => node === document.activeElement), true);
    await page.keyboard.press("Tab");
    assert.equal(await cancel.evaluate(node => node === document.activeElement), true);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await dialog.getByRole("alert").getByText(/impact changed/).waitFor();
    await dialog.getByText("3", { exact: true }).waitFor();
    assert.equal(submitted.length, 1);
    await dialog.getByRole("button", { name: "Permanently erase private content" }).click();
    await dialog.getByRole("alert").getByText(/Another Studio change/).waitFor();
    await dialog.getByRole("button", { name: "Permanently erase private content" }).click();
    await dialog.getByRole("button", { name: "Retry request" }).waitFor();

    await page.reload();
    await trigger.click();
    await dialog.getByRole("button", { name: "Retry request" }).click();
    await page.getByRole("heading", { name: "Fixture receipt destination" }).waitFor();
    assert.deepEqual(submitted[3], submitted[2]);
    assert.match(page.url(), /\/studio\/bin\?erasure=/);

    await other.unroute(`${origin}/epoch`);
    await other.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      window.dispatchEvent(new Event("online"));
    });
    await other.getByText("Fresh render").waitFor();
    assert.equal(await other.getByText("Synthetic old render").count(), 0);
    assert.equal(await other.getByText("Synthetic stale draft").count(), 0);
    assert.deepEqual(await other.evaluate(([key, unrelated]) => [sessionStorage.getItem(key), sessionStorage.getItem(unrelated)],
      [draft, otherDraft]), [null, "Independent draft"]);
  } finally { await browser.close(); }
});
