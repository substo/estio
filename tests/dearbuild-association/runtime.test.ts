import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { Agent, request } from "node:http";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { recentReviewNotes, reviewNoteDetail } from "../../lib/build/review-history-api";
import { associationCommandFor, associationDisabled, associationHistoryFor, associationReceiptFor,
  associationReviewFor } from "../../lib/build/review-note-association-api";
import { reviewNoteFeaturesFor } from "../../lib/build/review-note-features-api";
import { routingStatusFor } from "../../lib/build/routing-owner-status-api";
import { pinResponseFor } from "../../lib/build/review-pin-api";
import { auditResponseFor } from "../../lib/build/routing-audit-api";
import { scanSources, sourceFileId } from "../../lib/build/scanner";
import { buildTestAdmin, buildTestDatabase } from "../../lib/build/test-postgres";

const cli = require.resolve("next/dist/bin/next");
const path = "/api/build/review-note-association";
const memoryPath = "/api/build/product-memory";
const origin = "https://estio.co";
const headers = { host: "estio.co", origin, "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin",
  "sec-fetch-dest": "empty", "content-type": "application/json", "x-forwarded-host": "estio.co",
  "x-forwarded-proto": "https", "x-forwarded-for": "192.0.2.1", "x-forwarded-port": "443" };
type Changes = Record<string, string | string[] | null>;

function build(t: TestContext) {
  const cwd = mkdtempSync("/tmp/dearbuild-filing-");
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const write = (file: string, data: string) => writeFileSync(join(cwd, file), data);
  symlinkSync(realpathSync("node_modules"), join(cwd, "node_modules"));
  cpSync("lib", join(cwd, "lib"), { recursive: true });
  for (const route of [path, memoryPath]) {
    const dir = "app" + route;
    mkdirSync(join(cwd, dir), { recursive: true });
    copyFileSync(join(dir, "route.ts"), join(cwd, dir, "route.ts"));
  }
  copyFileSync("middleware.ts", join(cwd, "middleware.ts"));
  copyFileSync("tests/dearbuild-association/clerk.fixture.ts", join(cwd, "clerk.ts"));
  write("instrumentation.ts", `export async function register() {
    if (process.env.NEXT_RUNTIME === "nodejs") (await import("./lib/ops/process-diagnostics")).installProcessDiagnostics();
  }`);
  write("package.json", '{"name":"filing-probe","private":true}');
  write("tsconfig.json", JSON.stringify({ extends: "./base.json", include: ["middleware.ts", "app/**/*.ts"] }));
  copyFileSync("tsconfig.json", join(cwd, "base.json"));
  write("next.config.js", `module.exports = {
    experimental: { cpus: 1 },
    webpack(config) {
      config.cache = false;
      config.resolve.alias["@clerk/nextjs/server$"] = require.resolve("./clerk.ts");
      return config;
    },
    async rewrites() { return [{source:"/alias", destination:"${path}"}] }
  }`);
  write("offline.cjs", `
    const net = require("node:net");
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function(...args) {
      const [options, host] = Array.isArray(args[0]) ? args[0] : args;
      if ((typeof options === "object" ? options.host : host) !== "127.0.0.1")
        throw new Error("Blocked non-loopback connection");
      return connect.apply(this, args);
    };
  `);
  const env = {
    HOME: cwd, TMPDIR: cwd, PATH: dirname(process.execPath) + ":/usr/bin:/bin",
    DATABASE_URL: "postgresql://127.0.0.1:1/dearbuild_fixture",
    NODE_ENV: "production" as const, NPM_CONFIG_OFFLINE: "true", NEXT_TELEMETRY_DISABLED: "1",
    NODE_OPTIONS: "--dns-result-order=ipv4first --require " + join(cwd, "offline.cjs"),
  };
  execFileSync(process.execPath, [cli, "build", "--no-lint"], { cwd, env, timeout: 90000, stdio: "inherit" });
  return { cwd, env };
}

async function start(t: TestContext, fixture: ReturnType<typeof build>, dbUrl: string, enabled: boolean,
  { observe = true, lookup = false } = {}) {
  const env = { ...fixture.env, DATABASE_URL: dbUrl, DIRECT_URL: dbUrl, DEARBUILD_REVIEW_ENVIRONMENT: "production",
    PROCESS_ROLE: observe ? "web" : "all", DEARBUILD_OWNER_MEMORY_ENABLED: "1", SUBSTO_APP_HOSTS: "substo.com",
    ...(lookup && { DEARBUILD_OWNER_LOOKUP_ONLY: "1", DEARBUILD_OWNER_HISTORY_ENABLED: "1",
      DEARBUILD_OWNER_FILING_ENABLED: "1", DEARBUILD_OWNER_PIN_CORRECTIONS_ENABLED: "1",
      DEARBUILD_OWNER_ROUTING_READ_ENABLED: "1", DEARBUILD_OWNER_ROUTING_AUDIT_ENABLED: "1" }),
    ...(enabled && { DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex") }) };
  const server = spawn(process.execPath, [cli, "start", "-H", "localhost", "-p", "0"], {
    cwd: fixture.cwd, env, stdio: ["ignore", "pipe", "inherit"],
  });
  const agent = new Agent({ keepAlive: true });
  t.after(async () => {
    agent.destroy();
    if (server.exitCode === null && server.signalCode === null) {
      const done = once(server, "exit");
      server.kill("SIGTERM");
      await done;
    }
  });
  const port = await new Promise<number>((resolve, reject) => {
    let log = "";
    server.once("error", reject);
    const timer = setTimeout(() => reject(new Error(log || "No startup output")), 15000);
    server.once("exit", () => { clearTimeout(timer); reject(new Error(log)); });
    server.stdout.on("data", chunk => {
      if (log.includes("Ready in")) return;
      log += chunk;
      if (log.includes("Ready in")) {
        clearTimeout(timer);
        const match = log.match(/Local:\s+http:\/\/[^:]+:(\d+)/);
        if (!match || !Number(match[1])) return reject(new Error(log));
        resolve(Number(match[1]));
      }
    });
  });
  return (input: unknown, changes: Changes = {}, target = path, method = "POST") =>
    new Promise<{ status: number, body: string, cache?: string }>((resolve, reject) => {
      const fields: Record<string, string | string[]> = { ...headers };
      for (const [name, value] of Object.entries(changes)) {
        if (value === null) delete fields[name];
        else fields[name] = value;
      }
      const bytes = method === "GET" ? undefined : JSON.stringify(input);
      if (bytes) fields["content-length"] = String(Buffer.byteLength(bytes));
      const req = request({ host: "127.0.0.1", port, agent, method, path: target, headers: fields }, res => {
        let body = "";
        res.on("data", chunk => { body += chunk; });
        res.on("error", reject);
        res.on("end", () => resolve({ status: res.statusCode!, body, cache: res.headers["cache-control"] }));
      });
      req.on("error", reject);
      req.setTimeout(8000, () => req.destroy(new Error("Fixture timeout")));
      req.end(bytes);
    });
}

test("owner filing and Saved comments on stock Next production dispatch", async t => {
  const bin = process.env.DEARBUILD_TEST_PG_BIN;
  assert.ok(bin, "Use a private Prisma client and disposable PostgreSQL");
  const fixture = build(t);
  const database = await buildTestDatabase(t, bin);
  const { db, sql, url } = database;
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  const { admin } = await buildTestAdmin(t, database);
  sql("-c", `INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
    INSERT INTO access_request(realm,email,subject,state) VALUES ('estio','other@example.invalid','second','active');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','owner','OWNER'), ('estio-pilot','other','OWNER')`);
  const { reviewNoteColumns } = await import("../../lib/build/review-note-storage");
  const { reconcile } = await import("../../lib/build/store");
  const { confirmProductIdentity } = await import("../../lib/build/product-identity-store");
  const eventId = randomUUID(), review = { action: "review", eventId };
  const release = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
    at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
  const data = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId, comment: "Import video",
    selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } })), {
    projectId: "estio-pilot", reviewerId: admin.internalUserId, editionKey: "estio", origin,
    environment: "production", sessionVerifier: "d".repeat(64), release });
  assert.ok(data);
  const note = await db.buildReviewNote.create({ data });
  const file = "app/(main)/studio/(tenant)/library/page.tsx";
  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const previous = process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
    else process.env.DEARBUILD_OWNER_IDENTITY_ENABLED = previous;
  });
  process.env.DEARBUILD_OWNER_IDENTITY_ENABLED = "1";
  await confirmProductIdentity(new Request(origin + "/api/build/product-identity", { method: "POST", headers }), {
    action: "create-feature-from-page", id: "feature-" + randomUUID(), app: "estio", primaryArea: "Studio",
    pageId: sourceFileId(file), pageRevision: 1, name: "Import video", purpose: "Import from a URL",
  }, admin);

  await t.test("the listener URL alone never authorizes a request", async t => {
    const send = await start(t, fixture, url, true, { observe: false });
    assert.equal((await send(review)).status, 403);
  });
  await t.test("only an authorized owner sees the disabled response", async t => {
    const send = await start(t, fixture, url, false);
    const disabled = await send(review);
    assert.equal(disabled.status, 404);
    assert.equal(disabled.cache, "private, no-store");
    associationDisabled.parse(JSON.parse(disabled.body));
    assert.equal((await send(review, { "user-agent": "anonymous" })).status, 403);
    const saved = await send({ action: "read-review-note", eventId }, {}, memoryPath);
    assert.equal(saved.status, 200);
    assert.equal(saved.cache, "private, no-store");
    assert.equal(reviewNoteDetail.parse(JSON.parse(saved.body))?.eventId, eventId);
  });
  await t.test("only the exact authorized POST can use a reviewed option", async t => {
    const send = await start(t, fixture, url, true);
    async function success(input: unknown, changes: Changes = {}, target = path) {
      const result = await send(input, changes, target);
      assert.equal(result.status, 200);
      assert.equal(result.cache, "private, no-store");
      return JSON.parse(result.body);
    }
    const snapshot = associationReviewFor(eventId).parse(await success(review));
    assert.ok(snapshot && snapshot.current === null && snapshot.options[0]?.target);
    const command = associationCommandFor(snapshot).parse({ ...snapshot.options[0], eventId, disposition: "idea" });
    for (const target of ["/alias", path + "/child", path + ".js", path + "-extra", path.toUpperCase(),
      path.replace("/review", "/%72eview"), path.replace("/review", "%2Freview"), path + "%ZZ",
      path + "/../review-note-association", path + "#fragment", path + "?", path + "?_rsc=x", path + "?x=1"]) {
      const result = await send(command, {}, target);
      assert.ok([400, 403, 404].includes(result.status), target + " " + result.status);
    }
    for (const target of [path + "/", path.replace("/build", "//build"), path.replace("/build", "\\build")]) {
      assert.equal((await send(command, {}, target)).status, 308, target);
    }
    for (const method of ["GET", "PUT", "DELETE"]) assert.equal((await send(command, {}, path, method)).status, 403, method);
    const invalid: Changes[] = [
      { host: "substo.com" }, { host: "tenant.invalid" }, { host: "localhost" }, { host: "www.estio.co" },
      { "x-forwarded-host": null }, { "x-forwarded-host": "substo.com" }, { "x-forwarded-proto": "http" },
      { "x-forwarded-proto": ["https", "https"] }, { "x-forwarded-port": null }, { "x-forwarded-port": "3001" },
      { origin: null }, { origin: "https://substo.com" }, { "sec-fetch-site": "cross-site" }, { forwarded: "host=estio.co" },
      { "sec-fetch-mode": "navigate" }, { "sec-fetch-dest": "document" }, { "x-forwarded-proto": null },
      { "next-action": "test", "x-action-forwarded": "1" }, { "x-forwarded-host": ["estio.co", "estio.co"] },
      { authorization: "test" }, { "x-original-url": path }, { "x-http-method-override": "GET" },
      { "x-studio-tenant": "fixture" }, { "x-build-project": "estio-pilot" }, { "x-session-id": "fixture" },
      { "x-feature-id": "fixture" }, { "x-middleware-override-headers": "host" }, { "x-clerk-auth-status": "simulated" },
      { "user-agent": "anonymous" }, { "user-agent": "acting" }, { "user-agent": "changed" }, { "user-agent": "redirect" },
    ];
    for (const fields of invalid) {
      const result = await send(command, fields);
      assert.ok([403, 404].includes(result.status), JSON.stringify(fields) + " " + result.status);
    }
    assert.equal(await success(command, { "user-agent": "second" }), null);
    assert.equal((await send({ ...command, projectId: "other" })).status, 400);
    await Promise.all(Array.from({ length: 8 }, async (_, i) => {
      if (i % 2) assert.equal((await send(command, {}, path + "?")).status, 403);
      else assert.ok(associationReviewFor(eventId).parse(await success(review, { "user-agent": "identical" })));
    }));
    assert.equal(await db.buildReviewNoteAssociation.count(), 0);
    const receipt = associationReceiptFor(command).parse(await success(command));
    assert.equal(receipt?.revision, 1);
    assert.deepEqual(await success(command), receipt);
    const current = associationReviewFor(eventId, 1).parse(await success(review));
    assert.ok(current);
    const history = associationHistoryFor(current).parse(await success({ action: "history", eventId }));
    assert.equal(history?.items.length, 1);

    await t.test("Saved comments reads the filed idea only for its author with the public port", async () => {
      async function read(action: string) {
        const list = action === "recent-review-notes";
        const input = list ? { action } : { action, eventId };
        const deniedHeaders: Changes[] = [{ "x-forwarded-port": null }, { "user-agent": "anonymous" }, { "user-agent": "acting" }];
        for (const changes of deniedHeaders) {
          const denied = await send(input, changes, memoryPath);
          assert.equal(denied.status, 403, action + " " + JSON.stringify(changes));
          assert.equal(denied.cache, "private, no-store");
        }
        const other = await success(input, { "user-agent": "second" }, memoryPath);
        assert.deepEqual(other, list ? { items: [], partial: false } : null);
        return success(input, {}, memoryPath);
      }
      const list = recentReviewNotes.parse(await read("recent-review-notes"));
      assert.deepEqual(list.items.map(item => item.eventId), [eventId]);
      const detail = reviewNoteDetail.parse(await read("read-review-note"));
      assert.equal(detail?.eventId, eventId);
      assert.equal(detail?.recordedAt, list.items[0].recordedAt);
      assert.equal(detail?.comment, "Import video");
      const choices = reviewNoteFeaturesFor(eventId).parse(await read("suggest-review-note-features"));
      assert.deepEqual(choices, snapshot.choices);
      const status = routingStatusFor(eventId, 1).parse(await read("read-review-note-routing"));
      assert.deepEqual(status, { eventId, current: { revision: 1, disposition: "idea",
        target: { ...command.target, comparison: "matched" } }, delivery: { state: "unknown", reason: "no-evidence" } });
    });

    await t.test("the listener distinguishes pin corrections and routing feedback from filing and delivery", async t => {
      const request = await start(t, fixture, url, true, { lookup: true });
      const pin = { "x-dearbuild-routing": "pin-v1" };
      const audit = { "x-dearbuild-routing": "audit-v1" };
      const readPin = { action: "read-pin", eventId } as const;
      const readAudit = { action: "read-routing-feedback", eventId } as const;
      assert.equal((await send(readPin, pin)).status, 404);
      assert.equal((await send(readAudit, audit)).status, 404);
      const [placement, feedback] = await Promise.all([request(readPin, pin), request(readAudit, audit)]);
      assert.deepEqual([placement.status, feedback.status], [200, 200]);
      assert.equal(placement.cache, "private, no-store");
      assert.equal(feedback.cache, "private, no-store");
      assert.deepEqual(pinResponseFor(readPin).parse(JSON.parse(placement.body)).history, []);
      assert.deepEqual(auditResponseFor(readAudit).parse(JSON.parse(feedback.body)).history, []);
      const correction = { action: "correct-pin", eventId, expectedRevision: 0, changeId: randomUUID(),
        target: "studio.library.search", controlVersion: 1 } as const;
      const report = { action: "record-routing-feedback", eventId, expectedRevision: 0, changeId: randomUUID(),
        classificationRevision: 1, comparison: "matched", reportedAdvice: "idea", assessment: "right",
        sequence: 0, attemptFiling: 0, delivery: "no-evidence" } as const;
      const rejected: Changes[] = [
        { "x-forwarded-port": null }, { "user-agent": "anonymous" }, { "user-agent": "second" },
        { "x-dearbuild-routing": ["pin-v1", "audit-v1"] }, { "x-dearbuild-routing": "unknown" },
      ];
      for (const [body, marker, other] of [[correction, pin, audit], [report, audit, pin]] as const) {
        assert.equal((await request(body, other)).status, 400);
        assert.equal((await request(body)).status, 400);
        assert.equal((await request(body, { "x-dearbuild-routing": "v1" })).status, 404);
        // Even a valid body for the substituted operation cannot cross dispatch.
        assert.equal((await request(body, { ...other, "user-agent": "replace-operation" })).status, 403);
        assert.equal((await request(review, { ...marker, "user-agent": "remove-operation" })).status, 403);
        for (const denied of rejected) {
          assert.equal((await request(body, { ...marker, ...denied })).status, 403);
        }
      }
      assert.equal(await db.buildReviewPinCorrection.count(), 0);
      assert.equal(await db.buildRoutingAudit.count(), 0);
      const save = async () => {
        const placed = await request(correction, pin);
        const rated = await request(report, audit);
        assert.deepEqual([placed.status, rated.status], [200, 200]);
        const first = pinResponseFor(correction).parse(JSON.parse(placed.body));
        const second = auditResponseFor(report).parse(JSON.parse(rated.body));
        assert.equal(first.receipt?.target, correction.target);
        assert.equal(second.receipt?.assessment, report.assessment);
        return [first, second];
      };
      const results = await save();
      assert.deepEqual(await save(), results);
      assert.deepEqual(pinResponseFor(readPin).parse(JSON.parse((await request(readPin, pin)).body)).history, results[0].history);
      assert.deepEqual(auditResponseFor(readAudit).parse(JSON.parse((await request(readAudit, audit)).body)).history, results[1].history);
      assert.equal(await db.buildReviewPinCorrection.count(), 1);
      assert.equal(await db.buildRoutingAudit.count(), 1);
      assert.equal(await db.buildRoutingAttempt.count(), 0);
      assert.equal(await db.buildJob.count(), 0);
      assert.deepEqual(await db.buildReviewNote.findMany(), [note]);
    });
    sql("-c", `UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='owner'`);
    assert.equal((await send({ action: "read-review-note-routing", eventId }, {}, memoryPath)).status, 403);
    assert.equal((await send(command)).status, 403);
    assert.equal((await send(review)).status, 403);
    assert.equal(await db.buildReviewNoteAssociation.count(), 1);
    assert.deepEqual(await db.buildReviewNote.findMany(), [note]);
  });
});
