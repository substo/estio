import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { inspect } from "node:util";
import { cookiePrefix, launchHeader } from "../auth/dearbuild-review-http";
import { BuildForbidden } from "./project-access";
import type { Publication } from "./release-publication";
import { body, locationId, member, origin, reviewFixture, team } from "./review-authority.test.fixture";
import type { ReadInitialDocument, ReadServingPublication } from "./review-document-evidence";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const random = () => randomBytes(32).toString("hex");
const page = { path: "/studio/library", searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const scope = { projectId: "estio-pilot", reviewerId: "private-admin", locationId, origin,
  environment: "production", edition: "estio", routeTemplate: page.path } as const;
const first: Publication = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  slot: "blue", at: "2026-12-19T13:00:00.123456+00:00" };
const repeated = { ...first, at: "2026-12-19T13:00:00.123457+00:00" };
const selection = "active_location_id=" + locationId;
const actionHeader = "x-dearbuild-review-action", proofHeader = "x-dearbuild-review-proof";
const referenceHeader = "x-dearbuild-review-document";
const deny = (attempt: Promise<unknown>) => assert.rejects(attempt, (e: unknown) =>
  e instanceof BuildForbidden && e.message === "Operator required" && !e.cause);
type Launch = { reference: string; proof: string; launch: string; cookie: string };

test("original Library document and one launch on private PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, pg, socket, dir, blocked, request, ambient, session, select, authority } = await reviewFixture(t, bin!);
  const { openLibraryReviewDocument: open, exchangeLibraryReviewDocument: redeem, readLibraryReviewOpening: opening } = authority;
  const { handleReviewPost } = await import("./review-post");
  const { captureCorrelation, launchProof } = await import("./review-document-evidence");
  const local = new AsyncLocalStorage<Headers>();
  t.mock.method(require("next/headers"), "headers", async () => local.getStore() ?? ambient());
  const state = Object.assign(session, { sessionStatus: "active" });
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  let publication = first;
  const serving = () => ({ origin, routeTemplate: page.path, view: "saved-sources", serving: publication } as const);
  const initial = () => ({ ...serving(), method: "GET", originalTarget: page.path, initialDocument: true,
    rendered: first } as const);
  const read: ReadServingPublication = async target => {
    assert.deepEqual(target, scope);
    assert.ok(Object.isFrozen(target));
    return serving();
  };
  const render: ReadInitialDocument = async target => {
    assert.deepEqual(target, scope);
    return initial();
  };
  function navigate() {
    return new Headers({ host: "estio.co", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", "sec-fetch-dest": "document",
      "sec-fetch-user": "?1", referer: origin + "/dearbuild", cookie: selection });
  }
  async function document() {
    const result = await local.run(navigate(), () => open(page, render));
    assert.ok(result);
    const printed = inspect(result);
    const reference = result.take();
    assert.match(reference, /^[a-f0-9]{64}$/);
    assert.ok(!printed.includes(reference));
    assert.equal(JSON.stringify(result), "{}");
    assert.throws(() => result.take(), BuildForbidden);
    return reference;
  }
  function post<T>(action: string, value: Partial<Launch>, operation: (req: Request) => Promise<T>,
    overrides: Record<string, string> = {}, bytes = body) {
    const req = request({ headers: { "sec-fetch-mode": "same-origin", "sec-fetch-site": "same-origin",
      "sec-fetch-dest": "empty", referer: origin + (action === "issue" ? "/dearbuild" : page.path),
      [actionHeader]: action, [proofHeader]: value.proof!, [launchHeader]: value.launch ?? null,
      [referenceHeader]: action === "exchange" ? value.reference ?? null : null,
      cookie: value.cookie ?? selection, ...overrides }, body: bytes });
    return local.run(new Headers(req.headers), () => operation(req));
  }
  async function issue(reference: string, proof = random()) {
    // Independent wire calculation. Only this commitment goes to the opener.
    const commitment = createHash("sha256").update("dearbuild.review.document.v1:" + reference + ":" + proof).digest("hex");
    const result = await post("issue", { proof: commitment }, req =>
      handleReviewPost(req, { readServing: read, readLiveView: async () => null }));
    assert.equal(result.status, 204);
    return { reference, proof, launch: result.headers.get(launchHeader)!,
      cookie: selection + "; " + result.headers.get("set-cookie")!.split(";")[0] };
  }
  const exchange = (value: Launch, reader = read) => post("exchange", value, async req => {
    const result = await redeem(req, value.reference, reader);
    const session = result.take();
    assert.throws(() => result.take(), BuildForbidden);
    return { ...value, cookie: selection + "; " + cookiePrefix + value.launch + "=s." + session };
  });
  const sessionKey = (value: Launch) => captureCorrelation(value.cookie.split("=s.")[1], launchProof(value.launch, value.proof));
  const check = (value: Launch, action = "check") => post(action, value, req => handleReviewPost(req, null)).then(r => r.status);
  const inspectOpening = (value: Launch, key = sessionKey(value), target = scope, reader = read) =>
    post("note", value, req => opening(req, key, target, reader));
  const counts = async () => Promise.all(["grant", "session"].map(kind => db.buildReviewTicket.count({ where: { kind } })));
  const reset = () => run('TRUNCATE "BuildReviewTicket"');
  const lock = 'SELECT 1 FROM "BuildReviewTicket" FOR UPDATE';

  await t.test("only an eligible original rendering with independent matching evidence issues a reference", async () => {
    await local.run(navigate(), async () => {
      delete process.env[enabled];
      assert.equal(await open(page, render), null);
      process.env[enabled] = "1";
      assert.equal(await open(page, render), null);
      run(member);
      assert.equal(await open({ ...page, searchParams: { q: "" } }, render), null);
      assert.equal(await open({ ...page, access: { ...page.access, userId: "another" } }, render), null);
      assert.equal(await open(page, async () => null), null);
      assert.equal(await open(page, async () => { throw new Error("private"); }), null);
      for (const patch of [{ method: "POST" }, { originalTarget: "/studio/library?" }, { initialDocument: false },
        { rendered: null }, { view: "trends" }, { serving: repeated }, { rendered: { ...first, token: "private" } },
        { extra: true }, { rendered: { ...first, at: "2026-02-31T12:00:00+00:00" } }]) {
        assert.equal(await open(page, async () => ({ ...initial(), ...patch }) as ReturnType<typeof initial>), null);
      }
      let samples = 0;
      assert.equal(await open(page, async () => ++samples === 1 ? initial() : null), null);
    });
    const direct = navigate();
    direct.delete("referer");
    assert.equal(await local.run(direct, () => open(page, render)), null);
    assert.deepEqual(await counts(), [0, 0]);
  });

  await t.test("a late change to the original render suppresses the one-time delivery", async () => {
    let samples = 0;
    const original = session.sessionId;
    assert.equal(await local.run(navigate(), () => open(page, async () => {
      if (++samples === 3) session.sessionId = "changed";
      return initial();
    })), null);
    session.sessionId = original;
    assert.deepEqual(await counts(), [1, 0]);
    reset();
  });

  await t.test("overlapping launches cannot swap references, proof, grant or selector", async () => {
    const a = await issue(await document()), b = await issue(await document());
    for (const reference of ["", random(), b.reference, a.reference + "," + b.reference, [a.reference]]) {
      await deny(exchange({ ...a, reference: reference as string }));
    }
    await deny(exchange({ ...a, proof: b.proof }));
    await deny(exchange({ ...a, launch: b.launch, cookie: a.cookie.replace(a.launch, b.launch) }));
    await deny(exchange({ ...a, cookie: b.cookie.replace(b.launch, a.launch) }));
    await deny(post("exchange", a, req => redeem(req, a.reference, read), { [referenceHeader]: b.reference }));
    await deny(post("exchange", a, req => redeem(req, a.reference, read), { "x-publication": first.at }));
    await deny(exchange(a, async () => null));
    await deny(exchange(a, async () => ({ ...serving(), ambiguous: true })));
    publication = repeated;
    await deny(exchange(a));
    publication = first;
    assert.deepEqual(await counts(), [4, 0]);
    const [one, two] = await Promise.all([exchange(a), exchange(b)]);
    await deny(exchange(a));
    await deny(exchange(b));
    assert.deepEqual(await counts(), [0, 2]);
    for (const value of [one, two]) {
      assert.equal(await check(value), 204);
      assert.deepEqual(await inspectOpening(value), first);
    }
    const before = await db.buildReviewTicket.findMany({ orderBy: { verifier: "asc" } });
    assert.ok(before.every(row => row.openingDigest?.length === 64));
    for (const raw of [locationId, session.sessionId, session.userId, scope.reviewerId, first.at, first.buildId,
      ...[a, b, one, two].flatMap(v => [v.launch, v.proof, v.reference, v.cookie.split(/=[gs]\./)[1]]),
      sessionKey(one), sessionKey(two)]) assert.ok(!JSON.stringify(before).includes(raw));
    assert.equal(await inspectOpening(one, sessionKey(two)), null);
    assert.equal(await inspectOpening(one, random()), null);
    assert.equal(await post("note", one, req => opening(req, sessionKey(one), scope, read), { "x-build-id": first.buildId }), null);
    assert.equal(await inspectOpening({ ...one, proof: two.proof }), null);
    assert.equal(await inspectOpening({ ...one, launch: two.launch, cookie: one.cookie.replace(one.launch, two.launch) }), null);
    assert.equal(await inspectOpening({ ...one, cookie: one.cookie + "; " + one.cookie.split("; ")[1] }), null);
    for (const field of Object.keys(scope)) {
      assert.equal(await inspectOpening(one, sessionKey(one), { ...scope, [field]: "other" }), null);
    }
    for (const patch of [repeated, { slot: "green" as const }, { revision: "c".repeat(40) }, { buildId: "other" },
      { fingerprint: "d".repeat(64) }]) {
      publication = { ...first, ...patch };
      assert.equal(await inspectOpening(one), null);
    }
    publication = first;
    assert.deepEqual(await db.buildReviewTicket.findMany({ orderBy: { verifier: "asc" } }), before);
    assert.equal(await check(one, "end"), 204);
    assert.equal(await inspectOpening(one), null);
    assert.deepEqual(await inspectOpening(two), first);
    assert.equal(await check(two, "end"), 204);
    assert.deepEqual(await counts(), [0, 0]);
  });

  await t.test("a copied opening digest or missing evidence cannot prove another launch", async () => {
    const one = await exchange(await issue(await document()));
    const source = await db.buildReviewTicket.findFirstOrThrow();
    const two = await exchange(await issue(await document()));
    const where = { verifier: { not: source.verifier } };
    assert.deepEqual(await inspectOpening(two), first);
    await db.buildReviewTicket.updateMany({ where, data: { openingDigest: source.openingDigest } });
    assert.equal(await inspectOpening(two), null);
    await db.buildReviewTicket.updateMany({ where, data: { openingDigest: null } });
    assert.equal(await inspectOpening(two), null);
    assert.deepEqual(await inspectOpening(one), first);
    assert.equal(await inspectOpening(one, sessionKey(one), scope, async () => null), null);
    assert.equal(await inspectOpening(one, sessionKey(one), scope, async () => ({ ...serving(), extra: true })), null);
    delete process.env[enabled];
    assert.equal(await inspectOpening(one), null);
    process.env[enabled] = "1";
    assert.equal(await check(two, "end"), 204);
    assert.equal(await check(one, "end"), 204);
  });

  await t.test("two valid grants for one document race to one session, even on fresh Issue", async () => {
    const reference = await document();
    const a = await issue(reference), b = await issue(reference);
    const results = await Promise.allSettled([exchange(a), exchange(b)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.ok(results.some(r => r.status === "rejected" && r.reason instanceof BuildForbidden));
    await deny(exchange(await issue(reference)));
    assert.deepEqual(await counts(), [2, 1]);
    reset();
  });

  await t.test("a stale document cannot attach to a new grant under a changed identity or authority", async () => {
    const ref = await document();
    const original = session.sessionId;
    session.sessionId = "changed";
    await deny(exchange(await issue(ref)));
    session.sessionId = original;
    const value = await issue(ref);
    state.sessionStatus = "pending";
    await deny(exchange(value));
    state.sessionStatus = "active";
    session.actor = {};
    await deny(exchange(value));
    session.actor = null;
    select("other-location");
    await deny(exchange(value));
    select(locationId);
    run('UPDATE "BuildProjectMember" SET role=role');
    await deny(exchange(await issue(ref)));
    assert.equal((await counts())[1], 0);
    reset();
    const other = await document();
    run(team);
    await deny(exchange(await issue(other)));
    run('DELETE FROM "_LocationToUser"; DELETE FROM "UserLocationRole"');
    reset();
  });

  await t.test("blocked exchanges recheck document expiry, authority and publication before commit", async () => {
    const ref = await document();
    run(`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp()-interval '30 seconds'`);
    await deny(exchange(await issue(ref)));
    reset();
    const value = await issue(await document());
    await deny(blocked(lock, () => exchange(value), async () => { publication = repeated; }));
    publication = first;
    assert.deepEqual(await counts(), [2, 0]);
    const membership = 'SELECT 1 FROM "BuildProjectMember" FOR UPDATE';
    await deny(blocked(membership, () => exchange(value), async () => { publication = repeated; }));
    publication = first;
    await deny(blocked(membership, () => exchange(value), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
    }));
    assert.deepEqual(await counts(), [2, 0]);
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    reset();
    const expiring = await issue(await document());
    await deny(blocked(lock, () => exchange(expiring), async tx => {
      await tx.$executeRaw`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp()-interval '30 seconds'`;
    }));
    assert.deepEqual(await counts(), [2, 0]);
    reset();
  });

  await t.test("deferred failure rolls back both grants, late change loses delivery without reopening either", async () => {
    const value = await issue(await document());
    run(`CREATE FUNCTION refuse_opening() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture private-session'; END $$;
      CREATE CONSTRAINT TRIGGER refuse_opening AFTER INSERT ON "BuildReviewTicket" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION refuse_opening()`);
    await deny(exchange(value));
    assert.deepEqual(await counts(), [2, 0]);
    run('DROP TRIGGER refuse_opening ON "BuildReviewTicket"; DROP FUNCTION refuse_opening()');
    run(`CREATE FUNCTION hold_opening() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9021); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_opening AFTER INSERT ON "BuildReviewTicket" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION hold_opening()`);
    await deny(blocked("SELECT pg_advisory_xact_lock(9021)", () => exchange(value), async () => { publication = repeated; }));
    run('DROP TRIGGER hold_opening ON "BuildReviewTicket"; DROP FUNCTION hold_opening()');
    publication = first;
    assert.deepEqual(await counts(), [0, 1]);
    await deny(exchange(value));
    await deny(exchange(await issue(value.reference)));
    reset();
  });

  await t.test("revocation after session commit suppresses delivery and leaves the reference spent", async () => {
    const value = await issue(await document());
    let samples = 0;
    await deny(exchange(value, async () => {
      if (++samples === 4) run('UPDATE "BuildProjectMember" SET "revokedAt"=now()');
      return serving();
    }));
    assert.deepEqual(await counts(), [0, 1]);
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await deny(exchange(value));
    reset();
  });

  await t.test("normal sessions remain unbound and cannot claim a document with a post-load sample", async () => {
    const value = await issue(random());
    await deny(exchange(value));
    // Use the ordinary HTTP issuer so the selector carries the correct protocol bit.
    const proof = random();
    const grant = await post("issue", { proof }, req => handleReviewPost(req, null));
    assert.equal(grant.status, 204);
    const launch = grant.headers.get(launchHeader)!;
    assert.match(launch, /^[0-7][a-f0-9]{31}$/);
    const cookie = selection + "; " + grant.headers.get("set-cookie")!.split(";")[0];
    const session = await post("exchange", { proof, launch, cookie }, req => handleReviewPost(req, null));
    assert.equal(session.status, 204);
    const ordinary = { reference: random(), launch, proof,
      cookie: selection + "; " + session.headers.get("set-cookie")!.split(";")[0] };
    assert.equal(await check(ordinary), 204);
    assert.equal(await inspectOpening(ordinary), null);
    assert.equal(await check(ordinary, "end"), 204);
    reset();
  });

  await t.test("read-only sample participates in the actual note transaction and retries without touching the body", async () => {
    const value = await exchange(await issue(await document()));
    const bytes = JSON.stringify({ eventId: randomUUID(), comment: "Keep",
      selection: { kind: "page", routeTemplate: page.path, viewportClass: "wide" } });
    const save = () => post("note", value, req => handleReviewPost(req, {
      readServing: read,
      readLiveView: async (source, key, target) => {
        assert.equal(source, req);
        assert.ok(source.bodyUsed);
        assert.equal(key, sessionKey(value));
        assert.deepEqual(target, scope);
        return { origin, routeTemplate: page.path, view: "saved-sources", captured: first };
      },
    }), {}, bytes);
    const saved = await save();
    assert.equal(saved.status, 200);
    assert.deepEqual(await (await save()).json(), await saved.json());
    const changed = await blocked(lock, save, async () => { publication = repeated; });
    assert.equal(changed.status, 403);
    publication = first;
    run(`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp()-interval '10 minutes'`);
    assert.equal(await inspectOpening(value), null);
    assert.equal((await save()).status, 403);
    assert.equal(await db.buildReviewNote.count(), 1);
    reset();
  });

  await t.test("revocation or End during a sample suppresses the result", async () => {
    const value = await exchange(await issue(await document()));
    let samples = 0;
    const late = async () => {
      if (++samples === 2) assert.equal(await check(value, "end"), 204);
      return serving();
    };
    assert.equal(await inspectOpening(value, sessionKey(value), scope, late), null);
    assert.equal(samples, 2);
    const second = await exchange(await issue(await document()));
    run('UPDATE "BuildProjectMember" SET "revokedAt"=now()');
    assert.equal(await inspectOpening(second), null);
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    assert.equal(await inspectOpening(second), null);
    reset();
  });

  await t.test("restore invalidates pending documents and sessions, ticket purge preserves original feedback", async () => {
    const value = await exchange(await issue(await document())), pending = await document();
    const notes = await db.buildReviewNote.findMany();
    const dump = dir + "/documents.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    await check(value, "end");
    await db.$disconnect();
    pg("pg_restore", ...socket, "--clean", "-e", "-d", "postgres", dump);
    assert.deepEqual(await counts(), [1, 1]);
    assert.equal(await inspectOpening(value), null);
    await deny(exchange(await issue(pending)));
    reset();
    assert.deepEqual(await counts(), [0, 0]);
    assert.deepEqual(await db.buildReviewNote.findMany(), notes);
    const fresh = await exchange(await issue(await document()));
    assert.deepEqual(await inspectOpening(fresh), first);
    assert.equal(await check(fresh, "end"), 204);
    for (const table of ["BuildJob", "BuildTalk", "BuildMemoryEvent", "BuildNode", "BuildEdge", "BuildControl"]) {
      assert.equal(run('SELECT count(*) FROM "' + table + '"'), "0");
    }
  });
});
