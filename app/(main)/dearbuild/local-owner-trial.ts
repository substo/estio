// Read-only entry. No decision fixture or guidance handlers are installed here.
import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright";
import { seedLibraryDecisions } from "@/lib/build/new-conversation.test.fixture";
import { libraryFeedback, libraryRules } from "@/lib/build/test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "@/lib/build/test-postgres";
import { lookupOnly, runTrial, trialMode } from "./local-trial.test.fixture";
import { ownerSession } from "./offline-owner.test.fixture";
import { ownerRecords, question } from "./owner-lookup-journey.test.fixture";

const interactive = trialMode("--check", "--interactive");
const contents = `
  import { createRoot } from "react-dom/client";
  import Workspace from "./app/(main)/dearbuild/workspace";
  createRoot(document.querySelector("#root")).render(<Workspace />);
`;
const html = `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>DearBuild · Offline · Sample data</title><link rel="stylesheet" href="/fixture.css">
  <body spellcheck="false"><header style="background:#111;color:white;padding:10px 16px;font:14px/1.5 system-ui">
    <strong>Offline · Sample data · Read only</strong> &nbsp; Open Product. Choose an edition. Ask a Library question.
    Close this window to discard your draft.
  </header><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`;

async function sample(t: test.TestContext) {
  const database = await buildTestDatabase(t, process.env.DEARBUILD_TEST_PG_BIN!);
  const { db, sql } = database;
  const owner = await buildTestAdmin(t, database, "private-owner");
  await seedLibraryDecisions(db);
  await db.buildProjectMember.create({ data: { projectId: "estio-pilot", userId: owner.admin.internalUserId, role: "OWNER" } });
  delete process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
  delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  process.env.DEARBUILD_OWNER_LOOKUP_ONLY = "1";
  return { ...owner, db, records: () => ownerRecords(sql) };
}

async function verify(page: Page) {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const draft = page.getByRole("textbox", { name: "Question", exact: true });
  const preview = page.getByRole("region", { name: "Ask a question" });
  const edition = page.getByRole("combobox", { name: "Edition", exact: true });
  await page.getByText("Offline · Sample data · Read only").waitFor();
  assert.equal(await page.evaluate(() => "dearBuildFixture" in window || navigator.onLine), false);
  await edition.selectOption("estio");
  await draft.fill("What happens if I delete the same video URL twice?");
  await button("Preview guidance").press("Enter");
  await preview.getByText(/The match was weak/).waitFor();
  await draft.fill(question);
  for (const app of ["Estio", "Substo"]) {
    const estio = app === "Estio";
    const rule = estio ? libraryRules.current : libraryRules.substo;
    if (!estio) await edition.selectOption("substo");
    assert.equal(await draft.inputValue(), question);
    await button("Preview guidance").press("Enter");
    await preview.getByText(rule, { exact: true }).waitFor();
    await preview.locator("summary").filter({ hasText: "Reason and citations" }).press("Enter");
    for (const [label, revision, text] of [
      ["Accepted revision", estio ? 4 : 2, rule],
      ["Original feedback", 1, estio ? libraryFeedback.text : "Keep repeated imports separate."],
    ] as const) {
      await preview.getByRole("button", { name: `Open ${label} · ${app} · revision ${revision} ·` }).press("Enter");
      const history = page.getByRole("region", { name: app + " decisions and feedback" });
      await history.getByText("Cited revision").waitFor();
      assert.equal(await history.getByText(text, { exact: true }).textContent(), text);
      await button("Close history").press("Enter");
    }
  }
  await button("Select suggested product").press("Enter");
  const overview = page.getByRole("region", { name: "Product overview" });
  await overview.getByText(libraryRules.substo).waitFor();
  await button("Close product").press("Enter");
  await edition.selectOption("estio");
  const alias = page.getByRole("searchbox");
  await alias.fill("Add source");
  await alias.press("Enter");
  await overview.getByText(libraryRules.current).waitFor();
  await button("Preview guidance").press("Enter");
  await preview.getByText("Reviewed subject · Import video").waitFor();
  assert.equal(await draft.inputValue(), question);
  assert.equal(await page.evaluate(async () => {
    try {
      await fetch("/api/build/product-memory", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "write" }) });
      return false;
    } catch { return true; }
  }), true);
}

test("local owner trial", async t => {
  const { dispatch, fixture } = await ownerSession(t, () => sample(t));
  const before = fixture.records();
  try {
    await runTrial(t, {
      interactive, contents, html: () => html, handle: lookupOnly(dispatch),
      ready: page => page.getByRole("button", { name: "Product", exact: true }).waitFor(),
      async verify(page) {
        await page.getByRole("button", { name: "Product", exact: true }).press("Enter");
        await verify(page);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
        await page.setViewportSize({ width: 1440, height: 844 });
        await page.reload();
        await page.getByRole("button", { name: "Product", exact: true }).press("Enter");
        assert.equal(await page.getByRole("textbox", { name: "Question", exact: true }).inputValue(), "");
        await verify(page);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1440);
      },
    });
  } finally {
    assert.deepEqual(fixture.records(), before);
  }
});
