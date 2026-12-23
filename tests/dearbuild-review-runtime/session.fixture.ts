import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import type { Page } from "playwright";
import type { setup } from "./database.fixture";
import { startReported } from "./reported.fixture";
import type { Slot } from "./runtime.fixture";
import { privateReviewPort } from "../../scripts/build/review-wire";
import { connectBrowser } from "./tunnel.fixture";

type Runtime = Awaited<ReturnType<typeof setup>>;

export async function verifySession(t: TestContext, runtime: Runtime, slot: Slot,
  issueCertificate: (fixture: Runtime["fixture"]) => void, begin: (page: Page) => Promise<Page>) {
  const { db, fixture } = runtime;
  const { publication, privateKey, close } = await startReported(t, runtime, slot);
  issueCertificate(fixture);
  const cert = join(fixture.cwd, "test.pem");
  chmodSync(cert, 0o600);
  fixture.write("signer.der", privateKey.export({ format: "der", type: "pkcs8" }));
  const directory = new URL(runtime.url).searchParams.get("host");
  assert.ok(directory && /^\/tmp\/dearbuild-test-[a-zA-Z0-9]+$/.test(directory));
  const before = await db.buildReviewNote.count();

  async function launch(scenario: string) {
    const operator = spawn("/usr/bin/python3", ["-B", "tests/dearbuild-review-runtime/session.fixture.py",
      process.execPath, fixture.cwd, publication.revision, directory!, join(process.env.DEARBUILD_TEST_PG_BIN!, "psql"),
      String(slot), scenario], { stdio: ["ignore", "pipe", "pipe"], timeout: 90000 });
    const exit = once(operator, "close");
    t.after(async () => {
      if (operator.exitCode === null && operator.signalCode === null) operator.kill();
      await exit;
    });
    let errors = 0;
    operator.stderr.on("data", (chunk: Buffer) => { errors += chunk.length; });
    const lines = createInterface({ input: operator.stdout })[Symbol.asyncIterator]();
    const port = Number((await lines.next()).value);
    assert.ok(port > 1024 && port <= 65535);
    assert.equal(port === privateReviewPort, scenario !== "port");
    const status = await lines.next();
    if (scenario !== "valid" && scenario !== "drain") {
      assert.equal(status.done, true);
      assert.deepEqual(await exit, [1, null]);
      assert.equal(errors, 0);
      return;
    }
    assert.equal(status.value, "ready");
    return { port, async withdraw() {
      if (scenario === "valid") operator.kill("SIGUSR1");
      assert.deepEqual(await exit, [0, null]);
      assert.equal((await lines.next()).done, true);
      assert.equal(errors, 0);
      const socket = createConnection(port, "127.0.0.1");
      await assert.rejects(once(socket, "connect"), { code: "ECONNREFUSED" });
    } };
  }
  for (const scenario of ["port", "slot", "key"]) {
    await t.test("refuse an inconsistent " + scenario + " before readiness", async () => { await launch(scenario); });
  }
  await t.test("refuse a file readable by another account", async () => {
    chmodSync(cert, 0o644);
    try { await launch("permissions"); }
    finally { chmodSync(cert, 0o600); }
  });

  const session = await launch("valid");
  assert.ok(session);
  const { browser } = await connectBrowser(t, fixture, { port: session.port, ca: readFileSync(cert) });
  const context = await browser.newContext({ viewport: slot === 3001 ? { width: 390, height: 844 } : { width: 1360, height: 940 } });
  context.setDefaultTimeout(9500);
  await context.addCookies([{ name:"active_location_id", value:"private-location", url:"https://estio.co/", secure:true, httpOnly:true }]);
  const opener = await context.newPage();
  const tab = await begin(opener);
  await t.test("save once through the separate TLS process and reopen the original", async () => {
    await tab.getByRole("button", { name: "Save comment" }).press("Enter");
    await tab.getByText("Comment saved.").waitFor();
    await tab.getByRole("button", { name: "Done", exact: true }).press("Enter");
    await tab.getByText(/Review stopped/).waitFor();
    await tab.close();
    await opener.getByRole("button", { name: "Saved comments" }).press("Enter");
    const dialog = opener.getByRole("dialog", { name: "Saved comments" });
    await dialog.getByRole("button", { name: /Add source in the Library header/ }).first().press("Enter");
    for (const text of ["Keep my notes", "Avoid duplicate imports", "Reviewer-reported"])
      await dialog.getByText(text, { exact: true }).waitFor();
    const original = await db.buildReviewNote.findFirstOrThrow({ orderBy: { recordedAt: "desc" } });
    assert.equal(original.selectionSource, "reviewer-reported");
    assert.equal(original.placementKey, "studio.library.add-source");
    assert.equal(original.releaseRevision, publication.revision);
    assert.equal(original.buildId, publication.buildId);
  });
  await t.test("loss of the operator closes the port with the browser still open", () => session.withdraw());
  await t.test("a closed database gate retires a replacement listener without any browser requests", async () => {
    const replacement = await launch("drain");
    assert.ok(replacement);
    await close();
    await replacement.withdraw();
  });
  assert.equal(await db.buildReviewNote.count(), before + 1);
  assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildMemoryEvent.count(),
    db.buildReviewNoteAssociation.count(), db.buildRoutingInbox.count()]), [0, 0, 0, 0, 0]);
}
