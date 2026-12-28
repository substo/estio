import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { Duplex } from "node:stream";
import { once } from "node:events";
import { channel } from "node:diagnostics_channel";
import { ClientRequest } from "node:http";
import { recentReviewNotes, reviewNoteDetail } from "../../lib/build/review-history-api";
import { architecture } from "../../lib/build/architecture-api";
import { readFileSync } from "node:fs";
import { request as tlsRequest } from "node:https";
import { createReviewListener } from "../../scripts/build/review-listener";
import { privateReviewPort } from "../../scripts/build/review-wire";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { Page } from "playwright";
import { wireHeader } from "../../lib/auth/review-wire";
import { relayReviewResponse } from "../../scripts/build/review-forward";
import { supervisedReview } from "../../scripts/build/review-supervisor";
import { verifyGuidance } from "./signed-guidance.fixture";
import { verifySession } from "./session.fixture";
import { setup } from "./database.fixture";
import { startReported, verifyClosedOnly } from "./reported.fixture";
import { connectBrowser } from "./tunnel.fixture";
import type { Slot } from "./runtime.fixture";

const home = "https://estio.co/dearbuild";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
type Runtime = Awaited<ReturnType<typeof setup>>;

function issueCertificate({cwd, env}: Runtime["fixture"]) {
  execFileSync(
    "/opt/homebrew/opt/openssl/bin/openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=estio.co",
      "-addext",
      "subjectAltName=DNS:estio.co",
      "-keyout",
      "test.key",
      "-out",
      "test.pem",
    ],
    { cwd, env, stdio: "ignore" },
  );
}

async function startBrowser(t: TestContext, runtime: Runtime, slot: Slot) {
  const { fixture } = runtime;
  const { publication, privateKey, close } = await startReported(t, runtime, slot);
  const { cwd } = fixture;
  issueCertificate(fixture);
  // The two processes communicate over an inherited Unix socket pair. The
  // fixture supplies the lease and Caddy check. Each read samples the real
  // disposable gate using the separate Review database login.
  const database = new URL(runtime.url);
  const directory = database.searchParams.get("host");
  assert.ok(directory && /^\/tmp\/dearbuild-test-[a-zA-Z0-9]+$/.test(directory));
  async function supervise(dir: string) {
    const child = spawn("/usr/bin/python3", ["-B", "-c", `
from pathlib import Path
import runpy, subprocess, sys
operator = runpy.run_path("scripts/deploy-review-admission.py")
def query(role, statement):
    assert role == 'estio_review_app' and statement == 'SELECT review_admission.sample(false)'
    return subprocess.check_output([sys.argv[4], "-XwAt", "-h", sys.argv[3], "-p", "55439",
        "-U", role, "-d", "postgres", "-c", statement], env={}, timeout=5, text=True)
operator["watch_route"](3, Path(sys.argv[1]), sys.argv[2], lambda:None, query)
`, join(cwd, ".."), publication.revision, dir, join(process.env.DEARBUILD_TEST_PG_BIN!, "psql")],
      { stdio: ["ignore","ignore","ignore","pipe"] });
    const exit = once(child, "exit");
    const wire = child.stdio[3];
    assert.ok(wire instanceof Duplex);
    const route = supervisedReview(wire, slot, privateKey, "private");
    const stop = async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await Promise.all([exit, route.closed]);
    };
    t.after(stop);
    assert.equal(await route.ready, true);
    return { route, stop };
  }
  let operator = await supervise(directory);
  async function restart() {
    await operator.stop();
    operator = await supervise(directory!);
  }
  const ca = readFileSync(join(cwd, "test.pem"));
  const events: string[] = [];
  let ordinaryCount = 0;
  // Observe only route names and proof presence. Never retain cookies, query
  // values, bodies or proof bytes in the diagnostic channel.
  const forwards = new Set<string>();
  const clients = channel("http.client.request.start");
  function observe(message: unknown) {
    const { request } = message as { request: ClientRequest };
    if (!(request instanceof ClientRequest) || request.protocol !== "http:" ||
        request.host !== "127.0.0.1") return;
    const name = request.path.split("?")[0];
    forwards.add([request.hasHeader(wireHeader) ? "signed" : "ordinary", request.method,
      name.startsWith("/_next/static/") ? "asset" : name].join(" "));
  }
  clients.subscribe(observe);
  t.after(() => { clients.unsubscribe(observe); });
  const fingerprints: string[] = [];
  let loseReceipt = false;
  // Delay one fully received browser submission. Never forward a disconnected client.
  let onNote: (() => Promise<void>) | undefined;
  const holdNote = () => {
    let received!: () => void, release!: () => void;
    const pending = new Promise<void>((resolve) => {
      received = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    onNote = async () => {
      received();
      await released;
    };
    return { pending, release };
  };
  const listener = createReviewListener({ key: readFileSync(join(cwd, "test.key")), cert: ca }, {
    close: () => operator.route.close(),
    async handle(req, res) {
      const action = String(req.headers["x-dearbuild-review-action"] ?? req.url);
      if (req.url === "/dearbuild") events.push("visit " + req.headers["sec-fetch-site"]);
      try {
        if (action !== "note") {
          await operator.route.handle(req, res);
          events.push(action + " " + res.statusCode);
          return;
        }
        // Hold only a complete submission. Fault injection cannot read or change
        // the signed bytes, envelope, client address or destination.
        const submission = await operator.route.prepare(req, res);
        fingerprints.push(submission.content);
        if (onNote) {
          const hold = onNote;
          onNote = undefined;
          await hold();
        }
        const first = submission.send();
        // Keep the rejection handler attached while the child is restarting.
        const receipt = Promise.all([first, loseReceipt ? restart() : Promise.resolve()]);
        await assert.rejects(submission.send(), /Unsupported forwarding request/);
        const [reply] = await receipt;
        events.push(action + " " + reply.statusCode);
        if (loseReceipt && reply.statusCode === 200) {
          loseReceipt = false;
          reply.resume();
          res.writeHead(502, { "Cache-Control": "private, no-store" }).end();
          return;
        }
        await relayReviewResponse(reply, res);
        return;
      } catch {
        events.push("ingress rejected");
        res.writeHead(400).end();
      }
    },
    async ordinary(req, res) {
      ordinaryCount++;
      await operator.route.ordinary(req, res);
    },
  }, "private");
  const { server } = listener;
  const port = privateReviewPort;
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    listener.close();
    server.closeAllConnections();
  });
  await t.test("the direct listener rejects untrusted requests before selecting a handler", async () => {
    const probe = (path: string, headers: Record<string, string>, status: number) =>
      new Promise<void>((resolve, reject) => {
        const req = tlsRequest({
          host: "127.0.0.1", port, servername: "estio.co", ca, agent: false, path,
          headers: { host: "estio.co", ...headers }, timeout: 5000,
        }, reply => {
          reply.on("error", reject);
          reply.on("end", () => {
            if (reply.statusCode === status && reply.headers["cache-control"] === "private, no-store" &&
                !reply.headers[wireHeader]) resolve();
            else reject(Error("Unexpected listener response"));
          });
          reply.resume();
        });
        req.on("continue", () => reject(Error("Unexpected 100 Continue")));
        req.on("timeout", () => req.destroy(Error("Probe timeout")));
        req.on("error", reject);
        req.end();
      });
    for (const path of ["/dearbuild", "/studio/library"]) {
      await probe(path, { [wireHeader]: "fixture" }, 400);
      await probe(path, { "x-forwarded-host": "estio.co" }, 400);
      await probe(path, { host: "substo.com" }, 400);
      await probe(path, { host: "estio.co:" + port }, 400);
      await probe(path, { expect: "100-continue" }, 417);
    }
    assert.deepEqual(events, []);
    assert.equal(ordinaryCount, 0);
    await probe("/api/build/review", {}, 400);
    await probe("/studio/library", { "x-dearbuild-review-action": "note" }, 400);
    await probe("/api/build/chat-relay", {}, 400);
    assert.equal(forwards.size, 0);
  });
  const { browser } = await connectBrowser(t, fixture, { port, ca });
  const context = await browser.newContext({
    viewport: slot === 3001 ? { width: 390, height: 844 } : { width: 1360, height: 940 },
  });
  context.setDefaultTimeout(9500);
  await context.addCookies([
    {
      name: "active_location_id",
      value: "private-location",
      url: "https://estio.co/",
      secure: true,
      httpOnly: true,
    },
  ]);
  context.on("page", (p) => p.on("pageerror", (error) => events.push("Page error " + error.name)));
  t.after(() => {
    t.diagnostic(events.filter((e) => e.startsWith("note ") || e.startsWith("end ")).join(", "));
  });
  return {
    context,
    forwards,
    events,
    close,
    publication,
    holdNote,
    restart,
    withdrawn: () => operator.route.closed,
    fingerprints,
    lose: () => {
      loseReceipt = true;
    },
  };
}

async function checkLibrary(tab: Page) {
  // Review makes the underlying application inert while the picker is open.
  const sources = tab.locator('main[data-library-view="sources"]');
  await sources.locator("h1").filter({ hasText: /^Research library$/ }).waitFor();
  assert.deepEqual(await sources.locator("h3 a").allTextContents(), ["Selected Location reference"]);
  assert.doesNotMatch(await tab.content(), /Other Location reference|Substo reference|Archived reference|Deleted reference|Channel fixture/);
  assert.equal(await tab.locator('[data-dearbuild-placement="studio.library.add-source"]').count(), 1);
  assert.equal(await tab.locator('[data-dearbuild-placement="studio.library.add-source-empty"]').count(), 0);
}

async function begin(page: Page) {
  await page.goto(home);
  await page.getByRole("button", { name: "Review Library", disabled: false }).waitFor();
  const [tab] = await Promise.all([page.waitForEvent("popup"), button(page, "Review Library").press("Enter")]);
  await tab.waitForURL("https://estio.co/studio/library");
  await tab.waitForLoadState();
  await checkLibrary(tab);
  assert.equal(await tab.locator("[data-render]").count(), 1);
  await button(tab, "Add source in the Library header").press("Enter");
  await tab.getByText("Reviewer-reported", { exact: true }).waitFor();
  await tab.getByText(/your comment may still be saved/).waitFor();
  await tab.getByRole("textbox", { name: "Comment" }).fill("Keep my notes");
  await tab.getByRole("textbox", { name: "Goal (optional)" }).fill("Avoid duplicate imports");
  return tab;
}

test("signed browser Review through stock Next", async (t) => {
  const runtime = await setup(t, "reported");
  const { db, sql } = runtime;
  const records = readFileSync("prisma/migrations/20261028100000_studio_schema/migration.sql", "utf8")
    .match(/CREATE TABLE studio\.studio_records \([\s\S]*?\n\);/)?.[0];
  const deleted = readFileSync("prisma/migrations/20261207183742_studio_bin/migration.sql", "utf8")
    .match(/ALTER TABLE studio\.studio_records ADD COLUMN deleted_at timestamptz;/)?.[0];
  assert.ok(records && deleted);
  sql("-c", `${records}
    ${deleted}
    GRANT SELECT ON studio.studio_records TO serving;
    INSERT INTO studio.studio_records(location_id, kind, title, payload, deleted_at) VALUES
      ('private-location','reference','Selected Location reference','{}',NULL),
      ('other-location','reference','Other Location reference','{}',NULL),
      ('foreign','reference','Substo reference','{}',NULL),
      ('private-location','reference','Archived reference','{"archived":true}',NULL),
      ('private-location','reference','Deleted reference','{}',now()),
      ('private-location','channel','Channel fixture','{}',NULL)`);
  const snapshot = () => sql("-Atc", "SELECT row_to_json(r) FROM studio.studio_records r ORDER BY id").toString();
  const initial = snapshot();
  for (const migration of ["20261220120000_dearbuild_owner_chat","20261226140000_dearbuild_mac_reader", "20261220130000_dearbuild_chat_tasks",
    "20261221140000_dearbuild_task_preferences", "20261221170000_dearbuild_chat_input","20261222120000_dearbuild_task_access","20261223040000_dearbuild_thread_settlement"]) {
    sql("-c", "SET ROLE fixture_owner", "-f", "prisma/migrations/" + migration + "/migration.sql");
  }
  // The owner reads Work without a Mac. FOR SHARE needs a column update grant.
  sql("-c", `GRANT SELECT ON "BuildChatRelay","BuildChatTurn","BuildChatPreference","BuildJob","BuildNode" TO serving;
    GRANT UPDATE ("id") ON "User" TO serving;
    GRANT UPDATE ("userId") ON "BuildProjectMember" TO serving`);
  sql("-c", 'GRANT SELECT ON "BuildReviewNote" TO serving');
  assert.equal(
    sql("-Atc", `SELECT has_table_privilege('serving','"BuildReviewNote"','INSERT,UPDATE,DELETE')`)
      .toString()
      .trim(),
    "f",
  );
  if (process.env.REVIEW_SESSION_SIGNED === "1")
    await t.test("check-only mode rejects other signers and all open receipts", t => verifyClosedOnly(t, runtime));
  for (const slot of [3001, 3002] as const)
    await t.test("listener " + slot, async (t) => {
      if (process.env.REVIEW_SESSION_SIGNED === "1") {
        await verifySession(t, runtime, slot, issueCertificate, begin);
        assert.equal(snapshot(), initial);
        return;
      }
      const { context, forwards, events, close, publication, holdNote, fingerprints, lose, restart, withdrawn } = await startBrowser(
        t,
        runtime,
        slot,
      );
      const opener = await context.newPage();
      if (runtime.guidance) {
        const tab = slot === 3001 ? await begin(opener) : undefined;
        if (!tab) await opener.goto(home);
        assert.ok(runtime.feature);
        await verifyGuidance(opener, tab, sql, runtime.feature);
        assert.equal(snapshot(), initial);
        return;
      }
      const before = await db.buildReviewNote.count();
      await t.test("the private owner can trace an import from Product through the compiled panel", async () => {
        const page = await context.newPage();
        try {
          await page.goto(home);
          await button(page,"Product").press("Enter");
          const [response] = await Promise.all([
            page.waitForResponse(r => r.url() === "https://estio.co/api/build/owner-panels?view=architecture"),
            button(page,"App architecture").press("Enter"),
          ]);
          assert.equal(response.status(),200);
          assert.equal(response.headers()["cache-control"],"private, no-store");
          const graph = architecture.parse(await response.json());
          assert.equal(graph.app,null);
          const dialog = page.getByRole("dialog",{name:"App architecture"});
          await dialog.getByText("Build scan " + graph.digest.slice(0,8),{exact:false}).waitFor();
          await dialog.getByRole("searchbox").fill("Import video");
          await dialog.getByRole("button",{name:/^Import video/}).press("Enter");
          const trail = dialog.getByRole("region",{name:"Source path"});
          assert.match(await trail.innerText(), /library-import-form[\s\S]*API[\s\S]*library-import[\s\S]*studio_records/);
          const downstream = dialog.locator("summary").filter({hasText:"API routes and data"});
          await downstream.press("Enter");
          const destinations = dialog.getByRole("region",{name:"Reachable destinations"});
          await destinations.getByRole("textbox").fill("studio/studio_records");
          await destinations.getByRole("button",{name:/Show path.*studio\/studio_records$/}).press("Enter");
          const observed = destinations.getByRole("list",{name:"Path to studio/studio_records"});
          await observed.waitFor();
          const forwardFiles = await observed.locator("code").allTextContents();
          const forwardLines = await observed.getByRole("listitem").allInnerTexts();
          await downstream.press("Enter");
          await destinations.waitFor({state:"detached"});
          await trail.getByRole("button",{name:/API/}).press("Enter");
          await dialog.locator("code").getByText("app/api/studio/library/import/route.ts",{exact:true}).waitFor();
          await dialog.getByRole("region",{name:"Used by"}).getByRole("button",{name:/Request.*library-import-form/}).press("Enter");
          await dialog.locator("code").getByText(/library-import-form/).waitFor();
          await trail.getByRole("button",{name:/Data.*studio_records/}).press("Enter");
          await dialog.locator("summary").filter({hasText:"Linked features"}).press("Enter");
          await dialog.locator("summary").filter({hasText:/Show path from Import video/}).press("Enter");
          const path = dialog.getByRole("list",{name:"Path from Import video"});
          await path.waitFor();
          const [refreshed] = await Promise.all([
            page.waitForResponse(r => r.url() === response.url()),
            page.evaluate(() => {
              window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
              const search = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="search"]');
              if (!search || search.getClientRects().length) throw Error("Source links remained visible");
              window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
            }),
          ]);
          assert.equal(refreshed.status(),200);
          assert.equal(architecture.parse(await refreshed.json()).digest,graph.digest);
          await path.waitFor();
          const files = await path.locator("code").allTextContents();
          assert.deepEqual(forwardFiles,files);
          assert.deepEqual(forwardLines,await path.getByRole("listitem").allInnerTexts());
          assert.deepEqual(files,["app/(main)/studio/_components/library-import-form.tsx",
            "app/api/studio/library/import/route.ts","lib/studio/library-import.ts","studio/studio_records"]);
          for (const [i,file] of files.slice(0,-1).entries()) {
            const edge = graph.nodes.find(n=>n.file===file)?.edges.find(([target,kind]) =>
              target===files[i+1] && kind!=="type");
            assert.ok(edge);
            assert.ok((await path.getByRole("listitem").nth(i).innerText()).endsWith("line "+edge[2]));
          }
          await path.getByRole("button",{name:/library-import-form/}).press("Enter");
          await dialog.getByRole("heading",{name:"library-import-form",exact:true}).waitFor();
          await dialog.getByRole("searchbox").fill("Watched channels");
          await dialog.getByRole("button",{name:/^Watched channels/}).press("Enter");
          assert.match(await trail.innerText(), /trends-monitor[\s\S]*API[\s\S]*monitor-service[\s\S]*studio_trends_monitor_consents/);
          await trail.getByRole("button",{name:/API/}).press("Enter");
          await dialog.locator("code").getByText("app/api/studio/trends/monitors/route.ts",{exact:true}).waitFor();
          await dialog.getByRole("region",{name:"Used by"}).getByRole("button",{name:/Request.*trends-monitor/}).press("Enter");
          await dialog.locator("code").getByText(/trends-monitor\.tsx/).waitFor();
          await dialog.getByRole("searchbox").fill("studio-upload-form.tsx");
          await dialog.getByRole("button",{name:/studio-upload-form\.tsx/}).press("Enter");
          await trail.getByRole("button",{name:/API.*uploads/}).press("Enter");
          await dialog.getByRole("heading",{name:"uploads",exact:true}).waitFor();
          await dialog.locator("code").getByText("app/(main)/studio/(tenant)/uploads/api/route.ts",{exact:true}).waitFor();
          await page.keyboard.press("Escape");
          await dialog.waitFor({state:"hidden"});
          assert.equal(await db.buildReviewNote.count(),before);
          runtime.assertNoWork();
          assert.deepEqual(events.filter(e=>e.startsWith("visit ")),["visit none"]);
        } finally { await page.close(); }
      });
      await t.test("ordinary Library visits never receive Review controls", async () => {
        const ordinary = await context.newPage();
        await ordinary.goto("https://estio.co/studio/library");
        await checkLibrary(ordinary);
        assert.equal(await ordinary.locator("[data-render], [data-review-marker]").count(), 0);
        await ordinary.goto("https://estio.co/studio/library?page=1");
        await ordinary.getByText("No sources in this view", { exact: true }).waitFor();
        assert.equal(await ordinary.locator('[data-dearbuild-placement="studio.library.add-source-empty"]').count(), 1);
        assert.equal(await ordinary.locator("[data-render], [data-review-marker]").count(), 0);
        await ordinary.close();
        assert.equal(await db.buildReviewNote.count(), before);
      });
      const [tab, panel] = await Promise.all([
        begin(opener),
        opener.waitForResponse(response => response.url().startsWith("https://estio.co/api/build/owner-panels?view=home")),
      ]);
      assert.equal(panel.status(), 200);
      assert.equal(panel.headers()["cache-control"], "private, no-store");
      assert.equal((await panel.json()).view, "home");
      const barrier = holdNote();
      try {
        await button(tab, "Save comment").press("Enter");
        await Promise.race([barrier.pending, submissionTimeout(6000)]);
        await tab.close();
        assert.equal(await db.buildReviewNote.count(), before);
      } finally {
        barrier.release();
      }
      for (let i = 0; i < 80 && !events.includes("note 200"); i++)
        await new Promise((resolve) => setTimeout(resolve, 100));
      assert.ok(events.includes("note 200"));
      assert.equal(await db.buildReviewNote.count(), before + 1);
      const original = await db.buildReviewNote.findFirstOrThrow({ orderBy: { recordedAt: "desc" } });
      assert.equal(original.selectionSource, "reviewer-reported");
      assert.equal(original.placementKey, "studio.library.add-source");
      assert.equal(original.comment, "Keep my notes");
      assert.equal(original.goal, "Avoid duplicate imports");
      assert.equal(original.releaseRevision, publication.revision);
      const recent = recentReviewNotes.parse(
        await opener.evaluate(async () => {
          const response = await fetch("/api/build/product-memory", {
            method: "POST",
            mode: "same-origin",
            redirect: "error",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "recent-review-notes" }),
          });
          if (!response.ok || response.headers.get("cache-control") !== "private, no-store")
            throw Error("History unavailable");
          return response.json();
        }),
      );
      assert.equal(recent.items[0].eventId, original.eventId);
      const detail = await opener.evaluate(async (eventId) => {
        const response = await fetch("/api/build/product-memory", {
          method: "POST",
          mode: "same-origin",
          redirect: "error",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "read-review-note", eventId }),
        });
        return {
          status: response.status,
          cache: response.headers.get("cache-control"),
          data: response.ok ? await response.json() : null,
        };
      }, recent.items[0].eventId);
      assert.equal(detail.status, 200);
      assert.equal(detail.cache, "private, no-store");
      const saved = reviewNoteDetail.parse(detail.data);
      assert.equal(saved?.selectionSource, original.selectionSource);
      assert.equal(saved?.comment, original.comment);
      assert.equal(saved?.goal, original.goal);
      assert.equal(saved?.release.buildId, publication.buildId);
      assert.ok(events.includes("visit none"));
      assert.deepEqual(
        events.filter((e) => e.startsWith("note ")),
        ["note 200"],
      );
      await t.test("the owner reopens the original and locates only its placement", async () => {
        await button(opener, "Saved comments").press("Enter");
        const dialog = opener.getByRole("dialog", { name: "Saved comments" });
        await dialog.getByRole("button", { name: /Add source in the Library header/ }).first().press("Enter");
        await dialog.getByText(original.comment, { exact: true }).waitFor();
        await dialog.getByText(original.goal!, { exact: true }).waitFor();
        await dialog.getByText("Reviewer-reported", { exact: true }).waitFor();
        await dialog.getByRole("button", { name: "Locate in Library", disabled: false }).waitFor();
        const [located] = await Promise.all([opener.waitForEvent("popup"),button(opener, "Locate in Library").press("Enter")]);
        await located.getByText("Saved Library control marked.").waitFor();
        await checkLibrary(located);
        assert.equal(await located.locator('[data-dearbuild-placement="studio.library.add-source"] [data-review-marker]').count(),1);
        assert.equal(await located.locator("textarea").count(),0);
        const document = await located.content();
        assert.ok(!document.includes(original.comment) && !document.includes(original.goal!) && !document.includes(original.eventId));
        await located.close();
        assert.equal(await db.buildReviewNote.count(), before+1);
      });
      await opener.close();
      assert.deepEqual(
        events.filter((e) => e.startsWith("visit ")),
        ["visit none", "visit none"], // Separate direct visits to the chart and the Review launcher.
      );

      await t.test("a lost response needs an explicit retry of the original report", async () => {
        const next = await context.newPage();
        const retry = await begin(next);
        lose();
        await button(retry, "Save comment").press("Enter");
        await button(retry, "Try again").waitFor();
        assert.equal(fingerprints.length, 2);
        assert.equal(await db.buildReviewNote.count(), before + 2);
        await button(retry, "Try again").press("Enter");
        await retry.getByText("Comment saved.").waitFor();
        assert.equal(fingerprints.length, 3);
        assert.equal(fingerprints[1], fingerprints[2]);
        assert.notEqual(fingerprints[0], fingerprints[1]);
        const [ended] = await Promise.all([
          retry.waitForResponse((response) => response.request().headers()["x-dearbuild-review-action"] === "end"),
          button(retry, "Done").press("Enter"),
        ]);
        assert.equal(ended.status(), 204);
        await retry.getByText(/Review stopped/).waitFor();
        assert.ok(events.includes("end 204"));
        assert.equal(await db.buildReviewNote.count(), before + 2);
        await retry.close();
        await next.close();
      });

      await t.test("a new supervisor cannot send a Save prepared before its predecessor exited", async () => {
        const next = await context.newPage();
        const waiting = await begin(next);
        const barrier = holdNote();
        const prior = events.length;
        const rejected = waiting.waitForResponse(response => response.request().headers()["x-dearbuild-review-action"] === "note" &&
          response.status() === 400);
        try {
          await button(waiting, "Save comment").press("Enter");
          await Promise.race([barrier.pending, submissionTimeout(6000)]);
          await restart();
        } finally {
          barrier.release();
        }
        await rejected;
        assert.deepEqual(events.slice(prior).filter(event => event.startsWith("note ") || event === "ingress rejected"),
          ["ingress rejected"]);
        assert.equal(await db.buildReviewNote.count(), before+2);
        await waiting.close();
        await next.close();
      });

      for (const reason of ["access revoked", "release closed"])
        await t.test(reason + " after Check prevents a new write", async () => {
          const next = await context.newPage();
          const refused = await begin(next);
          const barrier = holdNote();
          const prior = events.length;
          try {
            try {
              await button(refused, "Save comment").press("Enter");
              await Promise.race([barrier.pending, submissionTimeout(6000)]);
              if (reason === "access revoked") sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=now()');
              else await close();
            } finally {
              barrier.release();
            }
            await refused.getByText(/Review stopped/).waitFor();
            assert.ok(events.slice(prior).includes("note 403"));
            assert.equal(await db.buildReviewNote.count(), before + 2);
            await refused.close();
            await next.close();
          } finally {
            if (reason === "access revoked") sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
          }
        });
      const blocked = await context.newPage();
      await blocked.goto(home);
      await button(blocked, "Saved comments").waitFor();
      assert.equal(await blocked.getByRole("button", { name: "Review Library" }).count(), 0);
      await t.test("Work shows the serving build after closing Library admission", async () => {
        await button(blocked, "Work").click();
        const history = blocked.getByRole("region", { name: "Recent changes" });
        const title = "Platform release · " + publication.revision.slice(0, 9);
        await history.getByText("Published again · " + title, { exact: true }).waitFor();
        assert.ok(!(await history.innerText()).includes(publication.fingerprint));
        assert.equal(sql("-Atc", 'SELECT count(*) FROM "BuildChatTurn"').toString().trim(), "0");
      });
      await t.test("the operator withdraws forwarding on the next gate read without a browser request", async () => {
        await Promise.race([withdrawn(), submissionTimeout(22000)]);
        const reply = await blocked.evaluate(async () => {
          const response = await fetch("/api/build/review", {
            method:"POST", body:"{}", cache:"no-store", redirect:"error",
          });
          return [response.status, response.headers.get("cache-control"), await response.text()];
        });
        assert.deepEqual(reply, [503, "private, no-store", ""]);
        const history = await blocked.evaluate(async () => {
          const response = await fetch("/api/build/product-memory", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "recent-review-notes" }), cache: "no-store", redirect: "error",
          });
          return [response.status, response.headers.get("cache-control"), await response.text()];
        });
        assert.deepEqual(history, [503, "private, no-store", ""]);
        assert.equal(await db.buildReviewNote.count(), before+2);
      });
      await t.test("only the launcher, private document and Review action receive proofs", () => {
        assert.deepEqual([...forwards].filter(row => row.startsWith("signed ")).sort(),
          ["signed GET /dearbuild", "signed POST /api/build/review", "signed POST /studio/library"]);
        for (const route of ["GET /studio/library", "GET asset", "GET /api/build", "GET /api/build/owner-panels",
          "GET /api/studio/tenant-context",
          "POST /api/build/product-memory", "POST /api/build/owner-chat"]) {
          assert.ok(forwards.has("ordinary " + route), route);
        }
      });
      assert.deepEqual(await db.buildReviewNote.findFirst({ where: { eventId: original.eventId } }), original);
      runtime.assertNoWork();
      assert.equal(events.filter(e => e === "ingress rejected").length, 1);
      assert.ok(!events.some((e) => e.startsWith("Page error")));
      assert.equal(snapshot(), initial);
    });
});

function submissionTimeout(ms: number) {
  return new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Submission timeout")), ms).unref());
}
