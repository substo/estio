import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign, X509Certificate } from "node:crypto";
import { get, type IncomingMessage } from "node:http";
import { checkHeader, checkMessage, checkReceipt, receiptHeader } from "../../lib/auth/review-check";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { hostname } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import { chromium, type Page } from "playwright";
import type { setup } from "./database.fixture";
import { startReported } from "./reported.fixture";
import type { Slot } from "./runtime.fixture";
import { checkServingWeb } from "../../scripts/build/review-check";
import { privateReviewPort } from "../../scripts/build/review-wire";
import { connectBrowser } from "./tunnel.fixture";

type Runtime = Awaited<ReturnType<typeof setup>>;

async function macWindow(t: TestContext, cert: string, slot: Slot) {
  const bridge = spawn("/usr/bin/python3", ["-IBS", "tests/dearbuild-review-runtime/browser-route.fixture.py", cert],
    { stdio: ["ignore", "pipe", "pipe"], timeout: 60000 });
  const finished = once(bridge, "close");
  t.after(async () => {
    if (bridge.exitCode === null && bridge.signalCode === null) bridge.kill();
    await finished;
  });
  let error = "";
  bridge.stderr.on("data", (chunk: Buffer) => { error = (error + chunk).slice(-1800); });
  const lines = createInterface({ input: bridge.stdout })[Symbol.asyncIterator]();
  const first = await lines.next();
  assert.ok(!first.done, "Private route failed " + error);
  const flags = JSON.parse(first.value) as string[];
  assert.equal(flags.length, 2);
  assert.match(flags[0], /^--host-resolver-rules=MAP estio\.co:443 127\.0\.0\.1:\d+$/);
  assert.equal(flags[1], "--disable-quic");
  // Only the disposable test certificate is trusted here. Deny all external DNS.
  const key = new X509Certificate(readFileSync(cert)).publicKey.export({ format: "der", type: "spki" });
  const pin = createHash("sha256").update(key).digest("base64");
  const browser = await chromium.launch({ channel: "chrome", args: [
    flags[0] + ", MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", flags[1], "--no-proxy-server",
    "--disable-gpu", "--disable-background-networking", "--ignore-certificate-errors-spki-list=" + pin] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: slot === 3001 ? { width: 390, height: 844 } : { width: 1360, height: 940 } });
  context.setDefaultTimeout(9500);
  await context.addCookies([{ name:"active_location_id", value:"private-location", url:"https://estio.co/", secure:true, httpOnly:true }]);
  const page = await context.newPage();
  return { page, async verifyClosed() {
    assert.deepEqual(await finished, [0, null], error);
    assert.equal((await lines.next()).value, "closed");
    await assert.rejects(page.goto("https://estio.co/dearbuild", { timeout: 5000 }), /ERR_CONNECTION_REFUSED|ERR_CONNECTION_CLOSED/);
  } };
}

export async function verifySession(t: TestContext, runtime: Runtime, slot: Slot,
  issueCertificate: (fixture: Runtime["fixture"]) => void, begin: (page: Page) => Promise<Page>) {
  const { db, fixture } = runtime;
  const { publication, generation, privateKey, close } = await startReported(t, runtime, slot);
  issueCertificate(fixture);
  const cert = join(fixture.cwd, "test.pem");
  chmodSync(cert, 0o600);
  fixture.write("signer.der", privateKey.export({ format: "der", type: "pkcs8" }));
  const other = generateKeyPairSync("ed25519").privateKey;
  fixture.write("other.der", other.export({ format: "der", type: "pkcs8" }));
  const directory = new URL(runtime.url).searchParams.get("host");
  assert.ok(directory && /^\/tmp\/dearbuild-test-[a-zA-Z0-9]+$/.test(directory));
  const before = await db.buildReviewNote.count();

  await t.test("only the exact signed local check gets one receipt and leaves ingress unused", async () => {
    const count = () => runtime.sql("-Atc","SELECT count(*) FROM review_admission.ingress").toString();
    const previous = count();
    function make(port: Slot = slot, time = Date.now()) {
      const id = time + "." + randomBytes(16).toString("hex");
      return id + "." + sign(null, checkMessage(port, id), privateKey).toString("base64url");
    }
    async function read(token?: string, extra: Record<string,string> = {}, path = "/api/version") {
      const reply = await new Promise<IncomingMessage>((resolve,reject) => {
        get({ host: "127.0.0.1", port: slot, agent: false, path, signal: AbortSignal.timeout(8000),
          headers: { host: "estio.co", connection: "close", "cache-control": "no-store",
            ...(token && { [checkHeader]: token }), ...extra } }, resolve).on("error", reject);
      });
      assert.equal(reply.statusCode, 200);
      assert.match(reply.headers["cache-control"] ?? "", /no-store/);
      assert.equal(reply.headers["set-cookie"], undefined);
      let body = "";
      for await (const chunk of reply) body += chunk;
      const parsed = JSON.parse(body);
      assert.deepEqual(parsed, { buildId: publication.buildId, checkedAt: parsed.checkedAt });
      assert.equal(new Date(parsed.checkedAt).toISOString(), parsed.checkedAt);
      assert.ok(!JSON.stringify(reply.headers).includes(generation));
      return reply.headers[receiptHeader];
    }
    assert.equal(await read(), undefined);
    assert.equal(await read(make(), {"x-forwarded-host":"estio.co"}), undefined);
    assert.equal(await read(make(), {cookie:"unused=yes"}), undefined);
    assert.equal(await read(make(), {}, "/api/version?extra=1"), undefined);
    assert.equal(await read(make(slot === 3001 ? 3002 : 3001)), undefined);
    assert.equal(await read(make(slot, Date.now() - 15000)), undefined);
    const valid = make();
    assert.equal(await read(valid), checkReceipt(valid.slice(0,46), generation, publication));
    assert.equal(await read(valid), undefined);
    assert.equal(await read(), undefined);
    assert.equal(count(), previous);
  });

  await t.test("the listener checks the exact release and generation without accepting stale credentials", async () => {
    const {at,buildId,fingerprint,revision,slot: name} = publication;
    const frame = (current = generation, stamp = at) =>
      JSON.stringify({generation:current,routed:{at:stamp,buildId,fingerprint,revision,slot:name}}) + "\n";
    assert.equal(await checkServingWeb(frame(), slot, privateKey), true);
    assert.equal(await checkServingWeb(frame(randomBytes(16).toString("hex")), slot, privateKey), false);
    assert.equal(await checkServingWeb(frame(generation,"2026-12-20T13:00:00.123457+00:00"), slot, privateKey), false);
    const operation = "review_access.lock_authority(text,text,text,boolean)";
    runtime.sql("-c", "REVOKE EXECUTE ON FUNCTION " + operation + " FROM estio_review_app");
    try {
      assert.equal(await checkServingWeb(frame(), slot, privateKey), false);
    } finally {
      runtime.sql("-c", "GRANT EXECUTE ON FUNCTION " + operation + " TO estio_review_app");
    }
    assert.equal(await checkServingWeb(frame(), slot, privateKey), true);
  });

  const journal = join(fixture.cwd, "..", "journal-" + slot);
  mkdirSync(journal, { mode: 0o700 });
  const authority = join(journal, "test-operator");
  const keygen = (args: string[], input?: string) =>
    execFileSync("/usr/bin/ssh-keygen", args, { env: { NODE_ENV:"test" }, input, timeout: 5000 });
  keygen(["-q", "-t", "ed25519", "-N", "", "-f", authority]);
  const pin = readFileSync(authority + ".pub", "ascii").split(" ")[1];
  writeFileSync(join(journal, "allowed-signers"), "estio-review-operator ssh-ed25519 " + pin + "\n", { mode: 0o600 });
  const receipts = () => readdirSync(journal).filter(name => name.endsWith(".json")).sort();
  let originalApproval = "";

  async function launch(scenario: string) {
    const operator = spawn("/usr/bin/python3", ["-B", "tests/dearbuild-review-runtime/session.fixture.py",
      process.execPath, fixture.cwd, publication.revision, directory!, join(process.env.DEARBUILD_TEST_PG_BIN!, "psql"),
      String(slot), scenario], { stdio: ["pipe", "pipe", "pipe"], timeout: 90000 });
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
    let status = await lines.next();
    if (["denied","disconnected","wrong-target","managed","replay"].includes(scenario)) {
      const message = String(status.value);
      const offer = JSON.parse(message);
      assert.equal(offer.host, hostname());
      assert.equal(offer.namespace, "estio-private-library-opening-v1");
      assert.equal(offer.expires - offer.issued, 120);
      assert.match(offer.nonce, /^[0-9a-f]{64}$/);
      assert.equal(offer.request.action, "one-private-library-session");
      assert.deepEqual(offer.request.publication, publication);
      assert.match(offer.request.bundle, /^[0-9a-f]{64}$/);
      assert.ok(!message.includes("local-review-lease"));
      const answer = scenario === "denied" ? "decline" : scenario === "replay" ? originalApproval :
        keygen(["-Y","sign","-q","-f",authority,"-n",offer.namespace], message + "\n").toString("base64");
      if (scenario === "managed") originalApproval = answer;
      if (scenario === "disconnected") operator.stdin.end(answer + "\n");
      else operator.stdin.write(answer + "\n");
      status = await lines.next();
    }
    if (scenario === "check-closed") {
      assert.equal(status.value, "checked");
      assert.deepEqual(await exit, [0, null]);
      assert.equal((await lines.next()).done, true);
      assert.equal(errors, 0);
      return;
    }
    if (scenario !== "managed" && scenario !== "valid" && scenario !== "drain" && scenario !== "revoke") {
      if (!status.done) {
        operator.kill("SIGUSR1");
        await exit;
        assert.fail("listener reported ready with " + scenario);
      }
      assert.deepEqual(await exit, [1, null]);
      assert.equal(errors, 0);
      return;
    }
    assert.equal(status.value, "ready");
    return { port, async withdraw() {
      if (scenario === "valid") operator.kill("SIGUSR1");
      if (scenario === "managed") operator.stdin.end();
      assert.deepEqual(await exit, [0, null]);
      if (scenario === "managed") assert.equal((await lines.next()).value, "closed");
      assert.equal((await lines.next()).done, true);
      assert.equal(errors, 0);
      const socket = createConnection(port, "127.0.0.1");
      await assert.rejects(once(socket, "connect"), { code: "ECONNREFUSED" });
    } };
  }
  for (const scenario of ["port", "slot", "key", "unenrolled signer"]) {
    await t.test("refuse an inconsistent " + scenario + " before readiness", async () => { await launch(scenario); });
  }
  await t.test("refuse a file readable by another account", async () => {
    chmodSync(cert, 0o644);
    try { await launch("permissions"); }
    finally { chmodSync(cert, 0o600); }
  });

  await t.test("the closed check refuses an already open gate", async () => {
    await launch("check-open");
    await launch("already-open");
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
  await t.test("withdrawing lock permission retires the idle listener even while admission is open", async () => {
    const replacement = await launch("revoke");
    assert.ok(replacement);
    const operation = "review_access.lock_authority(text,text,text,boolean)";
    runtime.sql("-c", "REVOKE EXECUTE ON FUNCTION " + operation + " FROM estio_review_app");
    try {
      await replacement.withdraw();
      const [row] = await db.$queryRaw<{ current: string }[]>`SELECT review_admission.sample(false)->>'generation' AS current`;
      assert.equal(row.current, generation);
    } finally {
      runtime.sql("-c", "GRANT EXECUTE ON FUNCTION " + operation + " TO estio_review_app");
    }
  });
  await t.test("a closed database gate retires a replacement listener without any browser requests", async () => {
    const replacement = await launch("drain");
    assert.ok(replacement);
    await close();
    await replacement.withdraw();
  });
  await t.test("the private operator verifies the serving process before opening without changing admission", async () => {
    const snapshot = () => runtime.sql("-Atc",
      "SELECT xmin::text, generation IS NULL, challenge IS NOT NULL FROM review_admission.gate").toString().trim();
    const closed = snapshot();
    assert.match(closed, /^\d+\|t\|t$/);
    await launch("denied");
    await launch("disconnected");
    assert.equal(receipts().length, 0);
    assert.equal(snapshot(), closed);
    await launch("check-wrong-signer");
    await launch("check-closed");
    assert.equal(snapshot(), closed);
    const socket = createConnection(privateReviewPort, "127.0.0.1");
    await assert.rejects(once(socket, "connect"), { code: "ECONNREFUSED" });
  });
  assert.equal(await db.buildReviewNote.count(), before + 1);
  await t.test("a different database identity refuses the operator before a gate write", async () => {
    const read = () => runtime.sql("-Atc",
      "SELECT xmin::text, generation IS NULL FROM review_admission.gate").toString().trim();
    const previous = read();
    await launch("wrong-target");
    assert.equal(receipts().length, 1);
    assert.equal(read(), previous);
  });
  await t.test("one authorized opening saves through Chrome and retires its own generation", async () => {
    const current = async () => (await db.$queryRaw<{ value: string | null }[]>`
      SELECT review_admission.sample(true)->>'generation' AS value`)[0].value;
    assert.equal(await current(), null);
    const managed = await launch("managed");
    assert.ok(managed);
    const active = await current();
    assert.match(active ?? "", /^[0-9a-f]{32}$/);
    assert.notEqual(active, generation);
    const mac = await macWindow(t, cert, slot);
    const editor = await begin(mac.page);
    assert.equal(mac.page.url(), "https://estio.co/dearbuild");
    assert.equal(editor.url(), "https://estio.co/studio/library");
    const pulse = await mac.page.evaluate(async () =>
      (await fetch("/.well-known/estio-review", { method: "HEAD", cache: "no-store" })).status);
    assert.equal(pulse, 400);
    await editor.getByRole("button", { name: "Save comment" }).press("Enter");
    await editor.getByText("Comment saved.").waitFor();
    await editor.getByRole("button", { name: "Done", exact: true }).press("Enter");
    await editor.getByText(/Review stopped/).waitFor();
    await editor.close();
    assert.equal(await current(), active);
    await managed.withdraw();
    await mac.verifyClosed();
    assert.equal(await current(), null);
    assert.equal(await db.buildReviewNote.count(), before + 2);
    const original = await db.buildReviewNote.findFirstOrThrow({ orderBy: { recordedAt: "desc" } });
    assert.equal(original.selectionSource, "reviewer-reported");
    assert.equal(original.placementKey, "studio.library.add-source");
    assert.equal(original.releaseRevision, publication.revision);
    assert.equal(original.buildId, publication.buildId);
  });
  await t.test("a fresh operator rejects a spent approval before changing admission", async () => {
    const read = () => runtime.sql("-Atc",
      "SELECT xmin::text, generation IS NULL FROM review_admission.gate").toString().trim();
    const previous = read();
    const journalBefore = receipts();
    assert.equal(journalBefore.length, 2);
    assert.ok(originalApproval);
    await launch("replay");
    assert.deepEqual(receipts(), journalBefore);
    assert.equal(read(), previous);
    assert.equal(await db.buildReviewNote.count(), before + 2);
  });
  runtime.assertNoWork();
}
