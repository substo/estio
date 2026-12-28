import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createSecretKey, randomBytes, randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import test from "node:test";
import { PrismaClient, type Prisma } from "@prisma/client";
import { launchHeader } from "../auth/dearbuild-review-http";
import type { Publication } from "./release-publication";
import { body, locationId, member, origin, reviewFixture } from "./review-authority.test.fixture";
import type { ReservedNoteEvidence } from "./review-launch-evidence";
import { webFixture } from "./serving-review-evidence.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const blue: Publication = { slot: "blue", revision: "a".repeat(40), buildId: "blue_1",
  fingerprint: "b".repeat(64), at: "2026-12-20T13:00:00.123456+00:00" };
const later = { ...blue, at: "2026-12-20T13:00:00.123457+00:00" };
const green: Publication = { ...blue, slot: "green", buildId: "green_2", fingerprint: "c".repeat(64),
  at: "2026-12-20T14:00:00+00:00" };
const page = { path: "/studio/library", searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const scope = Object.freeze({ projectId: "estio-pilot", reviewerId: "private-admin", locationId, origin,
  environment: "production", edition: "estio", routeTemplate: page.path } as const);
const selection = "active_location_id=" + locationId;
const proofHeader = "x-dearbuild-review-proof";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const random = () => randomBytes(32).toString("hex");
type Action = "begin" | "cancel" | "collect" | "exchange" | "note";
type Changes = { ingress?: Record<string, unknown>; responder?: Record<string, unknown> };

test("server-local release, original ingress and responding artifact under admission", { skip: !bin }, async t => {
  const { db, sql, url, request, authority, blocked } = await reviewFixture(t, bin!, "admission");
  sql("-c", "GRANT SELECT (realm, subject, state) ON access_request TO estio_review_app");
  const web = await webFixture(t);
  const { servingReviewEvidence } = await import("./serving-review-evidence");
  const { handleReviewPost } = await import("./review-post");
  const { launchProof, captureCorrelation } = await import("./review-document-evidence");
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  process.env[enabled] = "1";
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  run(`${member}; GRANT USAGE ON SCHEMA studio TO estio_review_app;
    GRANT SELECT ON studio.platform_profile_deletions, "Location", "UserLocationRole", "_LocationToUser" TO estio_review_app;
    GRANT UPDATE ON "Location" TO estio_review_app;
    GRANT USAGE ON SCHEMA review_admission TO estio_review_app, estio_review_operator;
    GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO estio_review_app;
    GRANT EXECUTE ON FUNCTION review_admission.close_gate(), review_admission.open_gate(uuid,text) TO estio_review_operator`);
  const operator = new PrismaClient({ datasourceUrl: url.replace("estio_review_app@", "estio_review_operator@") });
  t.after(() => operator.$disconnect());
  const close = async (tx: Prisma.TransactionClient = operator) =>
    (await tx.$queryRaw<{ token: string }[]>`SELECT review_admission.close_gate()::text AS token`)[0].token;
  let current = green, generation = "";
  async function publish(next: Publication) {
    const token = await close();
    if (next !== current) await web.publish(next, current);
    const input = JSON.stringify({ published: next, marker: next.revision, activePort: next.slot === "blue" ? 3001 : 3002,
      uncached: next });
    await operator.$executeRaw`SELECT review_admission.open_gate(${token}::uuid, ${input})`;
    current = next;
    // Simulate the operator handing the new generation to both observers once, at opening.
    generation = run("SELECT replace(generation::text, '-', '') FROM review_admission.gate");
    assert.match(generation, /^[a-f0-9]{32}$/);
  }

  const context = new AsyncLocalStorage<Request>();
  const key = createSecretKey(randomBytes(32));
  function observe(req: Request, action: Action | "render", change: Changes = {}, form = "") {
    const ingress = { method: "POST", origin, routed: { ...current }, generation,
      activePort: current.slot === "blue" ? 3001 : 3002 } as const;
    const responder = { artifact: { ...current }, generation, scope, view: "saved-sources" } as const;
    return servingReviewEvidence(req, () => {
      const request = context.getStore();
      if (!request) return null;
      return action === "render"
        ? { ...ingress, request, action, originalTarget: page.path, form, ...change.ingress }
        : { ...ingress, request, action, originalTarget: "/api/build/review", ...change.ingress };
    }, () => {
      const request = context.getStore();
      if (!request) return null;
      return action === "render"
        ? { ...responder, request, action, initialDocument: true, ...change.responder }
        : { ...responder, request, action, ...change.responder };
    });
  }
  function post(action: Action | "issue", bytes = body, extra: Record<string, string> = {}) {
    const plain = action === "begin" || action === "cancel" || action === "collect";
    return request({ body: bytes, headers: { "sec-fetch-mode": "same-origin", "sec-fetch-site": "same-origin",
      "sec-fetch-dest": "empty", cookie: selection, "x-dearbuild-review-action": action,
      referer: origin + (["issue", "begin", "cancel"].includes(action) ? "/dearbuild" : page.path),
      "content-type": plain ? "text/plain;charset=UTF-8" : "application/json",
      "content-length": String(Buffer.byteLength(bytes)), ...extra } });
  }
  function send(req: Request, action: Action, change?: Changes, capture?: ReservedNoteEvidence["readCapture"]) {
    const { read, readAdmission } = observe(req, action, change);
    return context.run(req, () => handleReviewPost(req, { mode: "reserved", key, read,
      ...(capture && { note: { readAdmission, readCapture: capture } }) }));
  }
  async function denied(result: Promise<Response>) {
    const response = await result;
    assert.equal(response.status, 403);
    assert.deepEqual([...response.headers.keys()].sort(), ["cache-control", "referrer-policy"]);
    assert.equal(await response.text(), "");
  }
  function reservation() {
    const seed = random(), commitment = hash("library-v1:" + seed);
    const wire = "library-v1:" + commitment, form = "reserved=" + commitment + "\r\n";
    const begin = (change?: Changes) => send(post("begin", wire), "begin", change);
    const render = (change?: Changes) => {
      const req = request({ url: origin + page.path, body: form, headers: {
        "x-studio-tenant": null, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
        "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", "sec-fetch-dest": "document",
        referer: origin + "/dearbuild", cookie: selection, "content-type": "text/plain", "content-length": "75" } });
      const { read } = observe(req, "render", change, form);
      return context.run(req, () => authority.renderLibraryReviewLaunch(page, { key, read }));
    };
    return { begin, render, wire, seed };
  }
  async function grant() {
    const r = reservation();
    assert.equal((await r.begin()).status, 204);
    const id = await r.render();
    assert.ok(id);
    const collected = await send(post("collect", id + ":" + r.seed), "collect");
    assert.equal(collected.status, 200);
    const reference = await collected.text(), proof = random();
    const issue = post("issue", body, { [proofHeader]: hash("dearbuild.review.document.v1:" + reference + ":" + proof) });
    const issued = await handleReviewPost(issue, { mode: "reserved", key, read: async () => null });
    assert.equal(issued.status, 204);
    const selector = issued.headers.get(launchHeader)!;
    const headers = { [launchHeader]: selector, [proofHeader]: proof };
    return { headers, exchange: (change?: Changes) => send(post("exchange", body, { ...headers,
      "x-dearbuild-review-document": reference, cookie: selection + "; " + issued.headers.get("set-cookie")!.split(";")[0] }),
    "exchange", change) };
  }
  async function launch() {
    const { headers, exchange } = await grant();
    const response = await exchange();
    assert.equal(response.status, 204);
    const cookie = response.headers.get("set-cookie")!.split(";")[0];
    const session = cookie.split("=s.")[1];
    // Prepare capture before constructing any Note request.
    const eventId = randomUUID();
    const prepared = JSON.stringify({ eventId, comment: "Independent draft",
      selection: { kind: "page", routeTemplate: page.path, viewportClass: "wide" } });
    const capture = { origin, routeTemplate: page.path, view: "saved-sources", generation, captured: current,
      sessionBinding: captureCorrelation(session, launchProof(headers[launchHeader], headers[proofHeader])),
      requestFingerprint: hash(prepared) } as const;
    function save(change?: Changes, bytes = prepared, readCapture?: ReservedNoteEvidence["readCapture"]) {
      const req = post("note", bytes, { ...headers, cookie: selection + "; " + cookie });
      return send(req, "note", change, readCapture ?? (async original => original === req ? capture : null));
    }
    return { eventId, save, capture };
  }

  await publish(blue);
  await t.test("original POST, action and both request identities must match the service call", async () => {
    const { wire, begin } = reservation();
    const other = post("begin", wire);
    for (const ingress of [{ request: other }, { method: "GET" }, { origin: "https://substo.com" },
      { originalTarget: "/api/build/review?" }, { originalTarget: "/studio/library" }, { action: "cancel" },
      { activePort: 3002 }, { routed: later }, { generation: random().slice(0, 32) }]) await denied(begin({ ingress }));
    for (const responder of [{ request: other }, { action: "cancel" }, { artifact: null },
      { scope: { ...scope, reviewerId: "other" } }, { scope: { ...scope, locationId: "other" } },
      { generation: random().slice(0, 32) }]) await denied(begin({ responder }));
    const { read } = observe(other, "begin");
    const req = post("begin", wire);
    await denied(context.run(req, () => handleReviewPost(req, { mode: "reserved", key, read })));
    assert.equal(await read(scope), null);
    const unavailable = servingReviewEvidence(req, () => { throw new Error("private reader failure"); }, () => null);
    assert.equal(await unavailable.read(scope), null);
    const wrongAction = observe(req, "cancel");
    assert.equal(await context.run(req, () => wrongAction.read(scope)), null);
    assert.equal(await context.run(req, () => observe(req, "begin").readAdmission(scope)), null);
    await denied(send(post("begin", wire, { "x-generation": generation }), "begin"));
    assert.equal(await db.buildReviewLaunch.count(), 0);
    assert.equal((await begin()).status, 204);
    assert.equal((await send(post("cancel", wire), "cancel")).status, 204);
  });

  await t.test("a changed generation after the reservation wait rolls back Begin", async () => {
    const r = reservation();
    const change: Changes = {};
    await denied(blocked("SELECT pg_advisory_xact_lock(1684170092, 1)", () => r.begin(change), async () => {
      await publish(blue);
      change.ingress = change.responder = { generation };
    }));
    assert.equal(await db.buildReviewLaunch.count(), 1); // Only the earlier cancellation remains.
    assert.equal((await r.begin()).status, 204);
  });

  await t.test("only the exact initial form and independently matching render consume a reservation", async () => {
    const r = reservation();
    assert.equal((await r.begin()).status, 204);
    for (const ingress of [{ form: r.wire }, { originalTarget: "/studio/library?view=sources" }, { form: undefined }]) {
      assert.equal(await r.render({ ingress }), null);
    }
    for (const responder of [{ artifact: later }, { initialDocument: false }, { view: "other" }]) {
      assert.equal(await r.render({ responder }), null);
    }
    assert.ok(await r.render());
  });

  await t.test("stale web process, marker, build, fingerprint, local publication and drain block Exchange", async () => {
    const { exchange } = await grant();
    web.env.PORT = "3002";
    await denied(exchange());
    web.env.PORT = "3001";
    web.env.ESTIO_WEB_REVISION = "d".repeat(40);
    await denied(exchange());
    web.env.ESTIO_WEB_REVISION = blue.revision;
    for (const file of ["BUILD_ID", "estio-source.sha256", "estio-published"]) {
      await writeFile(web.artifact(file), "stale\n");
      await denied(exchange());
      await web.publish(blue, green);
    }
    await web.publish(later, green);
    await denied(exchange());
    await web.publish(blue, green);
    await writeFile(web.artifact("estio-draining"), "");
    await denied(exchange());
    await rm(web.artifact("estio-draining"));
    await denied(exchange({ responder: { artifact: later } }));
    await denied(exchange({ ingress: { action: "begin" } }));
    assert.equal((await exchange()).status, 204);
  });

  await t.test("blue save checks every field, capture and original request before returning a minimal receipt", async () => {
    const tab = await launch();
    for (const patch of [{ slot: "green" }, { at: later.at }, { fingerprint: green.fingerprint },
      { buildId: green.buildId }, { revision: "c".repeat(40) }]) {
      await denied(tab.save({ responder: { artifact: { ...blue, ...patch } } }));
      await denied(tab.save({ ingress: { routed: { ...blue, ...patch } } }));
    }
    await denied(tab.save({ ingress: { originalTarget: "/api/build/review/" } }));
    await denied(tab.save({ responder: { request: post("note") } }));
    await denied(tab.save({}, undefined, async () => null));
    await denied(tab.save({}, "{}"));
    assert.equal(await db.buildReviewNote.count(), 0);
    const saved = await tab.save();
    assert.equal(saved.status, 200);
    assert.deepEqual([...saved.headers.keys()].sort(), ["cache-control", "content-type", "referrer-policy"]);
    const receipt = await saved.json();
    assert.deepEqual(Object.keys(receipt).sort(), ["eventId", "recordedAt"]);
    assert.equal(receipt.eventId, tab.eventId);
    assert.deepEqual(await (await tab.save()).json(), receipt);
    assert.equal(await db.buildReviewNote.count(), 1);
  });

  async function waitForAdmission() {
    for (let i = 0; i < 200; i++) {
      if (run(`SELECT EXISTS (SELECT FROM pg_stat_activity WHERE usename = 'estio_review_app' AND query LIKE '%review_admission.sample%'
        AND cardinality(pg_blocking_pids(pid)) > 0)`) === "t") return;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail("Expected a PostgreSQL lock wait");
  }

  await t.test("resample local files and both observations after the shared lock wait", async () => {
    const tab = await launch();
    for (const kind of ["drain", "ingress", "responder"]) {
      const change: Changes = {};
      let pending!: Promise<Response>;
      const rollback = new Error("cancel switch");
      await assert.rejects(operator.$transaction(async tx => {
        await close(tx);
        pending = tab.save(change);
        await waitForAdmission();
        if (kind === "drain") await writeFile(web.artifact("estio-draining"), "");
        if (kind === "ingress") change.ingress = { activePort: 3002 };
        if (kind === "responder") change.responder = { artifact: later };
        throw rollback;
      }), error => error === rollback);
      await denied(pending);
      await rm(web.artifact("estio-draining"), { force: true });
    }
    assert.equal(await db.buildReviewNote.count(), 1);
    assert.equal((await tab.save()).status, 200);
  });

  await t.test("close waits on the actual save transaction through deferred commit", async () => {
    const tab = await launch();
    run(`CREATE FUNCTION hold_save() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9017); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_save AFTER INSERT ON "BuildReviewNote" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION hold_save()`);
    const response = await blocked("SELECT pg_advisory_xact_lock(9017)", () => tab.save(), async () => {
      await assert.rejects(operator.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '250ms'`;
        await close(tx);
      }), /lock timeout/);
      assert.equal(await db.buildReviewNote.count(), 2);
    });
    assert.equal(response.status, 200);
    await close();
    assert.equal(await db.buildReviewNote.count(), 3);
    await denied(tab.save());
    await denied(reservation().begin());
  });

  await t.test("green accepts new work, identical blue rollback and another reopening reject prior generations", async () => {
    await publish(blue);
    const old = await launch();
    const pending = await grant();
    await publish(green);
    await denied(old.save());
    await denied(pending.exchange());
    const next = await launch();
    assert.equal((await next.save()).status, 200);
    await publish(blue);
    assert.notEqual(generation, old.capture.generation);
    await denied(next.save());
    await denied(pending.exchange());
    await denied(old.save());
    await denied(old.save({}, undefined, async () => ({ ...old.capture, generation })));
    const rollback = await launch();
    await close();
    await denied(rollback.save());
    await publish(blue);
    await denied(rollback.save({ ingress: { generation: rollback.capture.generation } }));
    await denied(rollback.save());
    const fresh = await launch();
    assert.equal((await fresh.save()).status, 200);
    assert.equal(await db.buildReviewNote.count(), 5);
  });
});
