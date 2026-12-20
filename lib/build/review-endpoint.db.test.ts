import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { chromium, type Page } from "playwright";
import type { Publication } from "./release-publication";
import type { ReviewPostEvidence } from "./review-document-evidence";
import { prepareLibraryReviewNote } from "./review-note";
import { body, endpoint, locationId, member, origin, reviewFixture } from "./review-authority.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const actionHeader = "x-dearbuild-review-action", proofHeader = "x-dearbuild-review-proof";
const launchHeader = "x-dearbuild-review-launch", prefix = "__Secure-DearBuild-Review-";
const referenceHeader = "x-dearbuild-review-document";
const location = "active_location_id=" + locationId;
const random = () => randomBytes(32).toString("hex");
const metadata = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin", "sec-fetch-dest": "empty" };
const enabled = "DEARBUILD_REVIEW_ENABLED";
type Overrides = Record<string, string | null>;

test("Review POST through the Estio middleware on disposable PostgreSQL", { skip: !bin }, async t => {
  const { createRouteMatcher } = await import("@clerk/nextjs/server");
  const { sql, db, session, request, select, ambient, blocked, authority } = await reviewFixture(t, bin!);
  const run = (statement: string) => sql("-c", statement);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const clerk = t.mock.fn();
  let behavior = "pass";
  const auth = Object.assign(async () => session, { protect: () => assert.fail("Unexpected page protection") });
  Object.assign(require("@clerk/nextjs/server"), {
    createRouteMatcher,
    clerkMiddleware: (callback: (authContext: typeof auth, req: NextRequest) => Promise<Response>) =>
      async (req: NextRequest) => {
        clerk();
        if (behavior === "error") throw new Error("private-session");
        if (behavior === "redirect") return Response.redirect(origin + "/sign-in", 307);
        const result = await callback(auth, req);
        if (behavior !== "pass") {
          result.headers.delete("x-middleware-next");
          result.headers.set("x-middleware-rewrite", behavior === "same" ? req.url : origin + "/");
        }
        return result;
      },
  });
  for (const [name, value] of Object.entries({ [enabled]: "", SUBSTO_APP_HOSTS: "substo.com", ESTIO_APP_HOSTS: "alias.example" })) {
    const saved = process.env[name];
    process.env[name] = value;
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  const { default: middleware, config } = await import("../../middleware");
  const { POST } = await import("../../app/api/build/review/route");
  const a = random(), b = random();
  const issue = { [actionHeader]: "issue", [proofHeader]: a, cookie: location, referer: origin + "/dearbuild", ...metadata };
  const make = (headers: Overrides = {}, url = endpoint, input = body) =>
    new NextRequest(request({ url, headers: { ...issue, ...headers }, body: input }));
  async function route(req: NextRequest) {
    assert.ok(unstable_doesMiddlewareMatch({ config, url: req.url }));
    const result = await middleware(req, undefined);
    assert.ok(result);
    assert.ok(!result.headers.has("location"));
    return result;
  }
  async function send(req: NextRequest, post = POST) {
    const before = clerk.mock.callCount();
    assert.equal((await route(req)).status, 200);
    assert.equal(clerk.mock.callCount(), before + 1);
    assert.ok(!req.bodyUsed);
    const response = await post(req);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    if (post === POST || response.status !== 200) assert.equal(response.body, null);
    return response;
  }
  async function denial(pending: Promise<Response>, status = 403) {
    const response = await pending;
    assert.equal(response.status, status);
    assert.equal(response.body, null);
    assert.deepEqual([...response.headers.keys()].sort(), ["cache-control", "referrer-policy"]);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  async function rejected(req: NextRequest, status = 404) {
    const result = await route(req);
    assert.equal(result.status, status);
    assert.match(result.headers.get("cache-control")!, /no-store/);
    for (const name of ["x-middleware-rewrite", "x-middleware-next", "set-cookie", launchHeader]) {
      assert.ok(!result.headers.has(name));
    }
    assert.ok(!req.bodyUsed);
  }

  await t.test("disabled in both layers, exact host and path before Clerk or site lookup", async () => {
    for (const setting of [undefined, "", "true", " 1", "0"]) {
      if (setting === undefined) delete process.env[enabled]; else process.env[enabled] = setting;
      await rejected(make());
      await denial(POST(make()), 404);
    }
    process.env[enabled] = "1";
    process.env.DEARBUILD_REVIEW_ENVIRONMENT = "preview";
    await rejected(make());
    await denial(POST(make()), 404);
    process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production";
    for (const host of ["substo.com", "tenant.example", "www.estio.co", "clerk.estio.co", "alias.example", "estio.co.example"]) {
      const req = make({ host, "x-forwarded-host": "estio.co" }, "https://" + host + "/api/build/review");
      await rejected(req);
      await denial(POST(req));
    }
    for (const path of ["/api/build/Review", "/api/build/%72eview", "/api/build%2Freview", "/api/build/review/",
      "/api/build/review//", "/api/build/review.js", "/api/build/review/other", "/api/build/review-other",
      "/api/build/review?x=1", "/api/build/review%2f", "/%61pi/build/review"]) {
      const req = make({}, origin + path);
      await rejected(req);
      await denial(POST(req));
    }
    for (const method of ["GET", "HEAD", "OPTIONS", "PUT", "DELETE", "PATCH"]) {
      const req = new NextRequest(endpoint, { method, headers: make().headers });
      await rejected(req);
      await denial(POST(req));
    }
    for (const [hop, status] of [["loop", 508], ["busy", 503]] as const) {
      await rejected(make({ "next-action": "test", "x-action-forwarded": "1", "x-estio-action-hop": hop }), status);
    }
    assert.equal(clerk.mock.callCount(), 0);
    for (behavior of ["redirect", "error", "other"]) await rejected(make());
    behavior = "same";
    await denial(send(make())); // No project membership.
    assert.equal(await db.buildProjectMember.count(), 0);
    assert.equal(await db.location.count(), 3);
    behavior = "pass";
    run(member);
  });

  await t.test("strict metadata, headers, raw cookie namespace and unchanged body", async () => {
    const fake = (i: number) => prefix + i.toString().padStart(32, "0") + "=g." + random();
    const cookie = fake(1);
    const invalid: Overrides[] = [
      { [actionHeader]: null }, { [actionHeader]: "Issue" }, { [actionHeader]: "issue, issue" },
      { [proofHeader]: null }, { [proofHeader]: a + ", " + a }, { [proofHeader]: "A".repeat(64) },
      { [proofHeader]: a.slice(1) }, { [launchHeader]: a.slice(0, 32) }, { "x-review-grant": a },
      { "x_dearbuild_review_action": "issue" }, { "x-dearbuild-review-session": a }, { authorization: "Bearer " + b },
      { "x-action": "check" }, { "x-session-token": a }, { "x-middleware-set-cookie": location },
      { "sec-fetch-site": null }, { "sec-fetch-site": "same-site" }, { "sec-fetch-mode": "cors" },
      { "sec-fetch-dest": "document" }, { origin: "https://substo.com" }, { referer: null },
      { "x-forwarded-host": "estio.co, estio.co" }, { "x-forwarded-proto": "http" }, { "x-forwarded-port": "80" },
      { referer: origin + "/studio/library" }, { referer: origin + "/dearbuild?x=1" }, { referer: origin + "/" },
      { "x-studio-tenant": locationId + ", " + locationId }, { cookie: null }, { cookie: "other=value" },
      ...[location, "__session=one; __session=two", "__session=one; __session_other=two",
        cookie + "; " + cookie, cookie + "; " + cookie.replace("01=", "02="), cookie + "x",
        prefix + "bad=g." + a, cookie.replace("=g.", "=g%2E"), cookie + ", " + cookie, "large=" + "x".repeat(8100),
        Array.from({ length: 8 }, (_, i) => fake(i)).join("; ")].map(value => ({ cookie: location + "; " + value })),
    ];
    for (const overrides of invalid) {
      const req = make(overrides);
      await rejected(req);
      await denial(POST(req));
      assert.ok(!req.bodyUsed);
    }
    for (const key of ["cookie", proofHeader, launchHeader, actionHeader, "referer"]) {
      const req = make();
      ambient().set(key, "different");
      await denial(POST(req));
    }
    for (const input of ["{", '{"action":"issue",' + body.slice(1), '{"routeTemplate":"/other"}',
      '{"routeTemplate":"/bad",' + body.slice(1), body.padEnd(65537)]) await denial(send(make({}, endpoint, input)));
    const invalidScope: Overrides[] = [{ "x-location-id": locationId }, { "content-type": "text/plain" }];
    for (const headers of invalidScope) await denial(send(make(headers)));
    assert.equal(await db.buildReviewTicket.count(), 0);
  });

  async function issueGrant(proof = a, post = POST) {
    const response = await send(make({ [proofHeader]: proof }), post);
    assert.equal(response.status, 204);
    const launch = response.headers.get(launchHeader)!;
    assert.ok(/^[0-9a-f]{32}$/.test(launch));
    const set = response.headers.getSetCookie();
    assert.equal(set.length, 1);
    const [pair, attributes] = set[0].split("; Path=");
    assert.equal(attributes, "/api/build/review; Max-Age=30; Secure; HttpOnly; SameSite=Strict");
    assert.ok(pair.startsWith(prefix + launch + "=g.") && !pair.includes(proof));
    return { [actionHeader]: "exchange", [launchHeader]: launch, cookie: location + "; " + pair, referer: origin + "/studio/library" };
  }
  async function exchange(grant: Awaited<ReturnType<typeof issueGrant>>, post = POST, reference?: string, proof = a) {
    const response = await send(make({ ...grant, [proofHeader]: proof, [referenceHeader]: reference ?? null }), post);
    assert.equal(response.status, 204);
    assert.deepEqual([...response.headers.keys()].sort(), ["cache-control", "referrer-policy", "set-cookie"]);
    assert.equal(response.headers.getSetCookie().length, 1);
    const [pair, attributes] = response.headers.getSetCookie()[0].split("; Path=");
    assert.equal(attributes, "/api/build/review; Max-Age=600; Secure; HttpOnly; SameSite=Strict");
    assert.ok(pair.startsWith(prefix + grant[launchHeader] + "=s.") && !pair.includes(proof));
    if (reference) assert.ok(!pair.includes(reference));
    return { ...grant, [proofHeader]: proof, [actionHeader]: "check", cookie: location + "; " + pair };
  }

  await t.test("renaming, wrong proof, uncertain exchange, replay and one-time end", async () => {
    const grant = await issueGrant();
    const launch = grant[launchHeader], other = random().slice(0, 32);
    for (const invalid of [null, launch + ", " + launch, other, launch + "0", "A".repeat(32)]) {
      await denial(POST(make({ ...grant, [launchHeader]: invalid })));
    }
    await denial(send(make({ ...grant, [launchHeader]: other, cookie: grant.cookie.replace(launch, other) })));
    await denial(send(make({ ...grant, [proofHeader]: b })));
    await denial(POST(make({ ...grant, [actionHeader]: "check" })));
    await denial(POST(make({ ...grant, referer: origin + "/dearbuild" })));
    const abort = new AbortController();
    const interrupted = new NextRequest(make(grant), { signal: abort.signal });
    await denial(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => send(interrupted), async () => abort.abort()));
    assert.equal(await db.buildReviewTicket.count({ where: { kind: "grant" } }), 1);
    run(`CREATE FUNCTION reject_ticket() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture private-session'; END $$;
      CREATE CONSTRAINT TRIGGER reject_ticket AFTER INSERT ON "BuildReviewTicket" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION reject_ticket()`);
    await denial(send(make(grant)));
    await denial(send(make()));
    run('DROP TRIGGER reject_ticket ON "BuildReviewTicket"; DROP FUNCTION reject_ticket()');
    assert.equal(await db.buildReviewTicket.count(), 1);
    await exchange(grant); // Discard the committed response.
    await denial(send(make(grant)));
    const current = await exchange(await issueGrant());
    const end = { ...current, [actionHeader]: "end" };
    await denial(send(make({ ...end, [proofHeader]: b })));
    const check = await send(make(current));
    assert.equal(check.status, 204);
    assert.ok(!check.headers.has("set-cookie"));
    const done = await send(make(end));
    assert.equal(done.status, 204);
    assert.ok(done.headers.get("set-cookie") === prefix + current[launchHeader] +
      "=; Path=/api/build/review; Max-Age=0; Secure; HttpOnly; SameSite=Strict");
    await denial(send(make(current)));
    await denial(send(make(end)));
  });

  await t.test("concurrent exchanges deliver only one cookie and never erase the winner", async () => {
    const grant = await issueGrant();
    const results = await Promise.all([POST(make(grant)), POST(make(grant))]);
    assert.deepEqual(results.map(r => r.status).sort(), [204, 403]);
    assert.equal(results.flatMap(r => r.headers.getSetCookie()).length, 1);
    assert.ok(!results.find(r => r.status === 403)!.headers.has("set-cookie"));
  });

  await t.test("logout, impersonation, changed context, deletion, revocation and database expiry", async () => {
    const current = await exchange(await issueGrant()), grant = await issueGrant();
    delete process.env[enabled];
    await rejected(make(current));
    await denial(POST(make(current)), 404);
    await denial(POST(make(grant)), 404);
    process.env[enabled] = "1";
    const saved = { ...session };
    for (const patch of [{ isAuthenticated: false }, { actor: {} }, { sessionId: "different" }]) {
      Object.assign(session, patch);
      await denial(send(make(current)));
      await denial(send(make(grant)));
      Object.assign(session, saved);
    }
    select("other-location");
    await denial(send(make({ ...current, "x-studio-tenant": "other-location",
      cookie: current.cookie.replace(locationId, "other-location") })));
    select(locationId);
    run("INSERT INTO studio.platform_profile_deletions VALUES ('estio','clerk')");
    await denial(send(make(current)));
    await denial(send(make(grant)));
    run('DELETE FROM studio.platform_profile_deletions; UPDATE "BuildProjectMember" SET "revokedAt"=now()');
    await denial(send(make(current)));
    await denial(send(make()));
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await denial(send(make(current)));
    await denial(send(make(grant)));
    const fresh = await exchange(await issueGrant()), pending = await issueGrant();
    run(`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp()-interval '10 minutes'`);
    await denial(send(make(fresh)));
    await denial(send(make(pending)));
  });

  await t.test("note requires the original session, exact bytes and a trusted live capture", async t => {
    const { handleReviewPost } = await import("./review-post");
    Object.assign(session, { sessionStatus: "active" });
    const prepare = () => prepareLibraryReviewNote({
      comment: " Keep Café 📝\r\n ", goal: "Keep both lines",
      selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" },
    })!;
    const prepared = prepare();
    const input = prepared.body;
    const captured = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
      at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
    const republished = { ...captured, at: "2026-12-19T13:00:00.123457+00:00" };
    let serving: Publication = captured;
    let live = true;
    const bindings = new Set<string>();
    const target = { origin, routeTemplate: "/studio/library", view: "saved-sources" } as const;
    const evidence: ReviewPostEvidence = {
      readServing: async scope => {
        assert.ok(Object.isFrozen(scope) && scope.locationId === locationId && scope.reviewerId === "private-admin");
        return { ...target, serving };
      },
      readLiveView: async (source, key, scope) => {
        assert.ok(source.bodyUsed && Object.isFrozen(scope));
        assert.equal(scope.locationId, locationId);
        assert.equal(scope.reviewerId, "private-admin");
        bindings.add(key);
        return live ? { ...target, captured } : null;
      },
    };
    const documented = (req: Request) => handleReviewPost(req, evidence);
    async function documentGrant(proof = a) {
      // Simulate only the original authorized Library render and its two observations.
      request({ method: "GET", url: origin + target.routeTemplate, body: null,
        headers: { "x-studio-tenant": null, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
        "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", "sec-fetch-dest": "document",
        "sec-fetch-user": "?1", referer: origin + "/dearbuild", cookie: location } });
      const delivery = await authority.openLibraryReviewDocument({
        path: target.routeTemplate, searchParams: {}, view: "sources", locationId,
        access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" },
      }, async () => ({ ...target, method: "GET", originalTarget: target.routeTemplate, initialDocument: true,
        rendered: captured, serving }));
      assert.ok(delivery);
      const reference = delivery.take();
      const commitment = createHash("sha256").update("dearbuild.review.document.v1:" + reference + ":" + proof).digest("hex");
      const grant = await issueGrant(commitment, documented);
      return { reference, commitment, grant, headers: { ...grant, [proofHeader]: proof, [referenceHeader]: reference } };
    }

    await t.test("document header is private, exact and Exchange-only in both gates", async () => {
      const { headers, reference } = await documentGrant();
      const ordinaryGrant = await issueGrant();
      await denial(send(make(ordinaryGrant), documented));
      await denial(send(make({ ...ordinaryGrant, [referenceHeader]: reference }), documented));
      await denial(send(make({ ...ordinaryGrant, [referenceHeader]: reference })));
      const ordinary = await exchange(ordinaryGrant);
      const invalid = [
        make({ [referenceHeader]: reference }),
        ...["check", "end", "note"].map(action => make({ ...ordinary, [actionHeader]: action, [referenceHeader]: reference })),
        ...["", "A".repeat(64), "z".repeat(64), reference.slice(1), reference + "0", reference + "," + reference]
          .map(value => make({ ...headers, [referenceHeader]: value })),
        make({ ...headers, "x_dearbuild_review_document": reference }),
        make({ ...headers, "x-document-reference": reference }),
        make({ ...headers, "x-middleware-request-x-dearbuild-review-document": reference }),
      ];
      const duplicate = make(headers);
      duplicate.headers.append(referenceHeader, reference);
      const before = clerk.mock.callCount();
      for (const req of [...invalid, duplicate]) {
        await rejected(req);
        await denial(documented(req));
        assert.ok(!req.bodyUsed);
      }
      assert.equal(clerk.mock.callCount(), before);
      for (const key of [referenceHeader, "x_dearbuild_review_document"]) {
        const req = make(headers);
        ambient().set(key, random());
        await denial(send(req, documented));
        assert.ok(!req.bodyUsed);
      }
      const stripped = make(headers);
      ambient().delete(referenceHeader);
      await denial(send(stripped, documented));
      for (const bytes of [body.padEnd(65537), '{"routeTemplate":"/other",' + body.slice(1),
        '{"reference":"' + reference + '",' + body.slice(1)]) {
        await denial(send(make(headers, endpoint, bytes), documented));
      }
      await denial(send(make({ ...headers, "x-publication": captured.at }), documented));
      await denial(send(make({ ...ordinary, [actionHeader]: "note" }, endpoint, input), documented));
      assert.equal(await db.buildReviewNote.count(), 0);
      assert.equal((await send(make(ordinary))).status, 204);
      bindings.clear();
    });

    await t.test("committed exchange with a stale response stays spent and delivers no cookie", async () => {
      const { headers } = await documentGrant();
      const count = () => db.buildReviewTicket.count({ where: { openingDigest: { not: null } } });
      const before = await count();
      run(`CREATE FUNCTION hold_exchange() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(9018); RETURN NEW; END $$;
        CREATE CONSTRAINT TRIGGER hold_exchange AFTER INSERT ON "BuildReviewTicket" DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION hold_exchange()`);
      await denial(blocked("SELECT pg_advisory_xact_lock(9018)", () => send(make(headers), documented),
        async () => { serving = republished; }));
      run('DROP TRIGGER hold_exchange ON "BuildReviewTicket"; DROP FUNCTION hold_exchange()');
      serving = captured;
      assert.equal(await count(), before + 1);
      await denial(send(make(headers), documented));
    });

    const first = await documentGrant(), second = await documentGrant(b);
    await t.test("neither missing evidence nor the commitment can downgrade a document grant", async t => {
      const { headers, grant, commitment, reference } = first;
      const before = await db.buildReviewTicket.count();
      const logs = (["log", "warn", "error", "info", "debug"] as const).map(method => t.mock.method(console, method, () => {}));
      const unconfigured = make(headers);
      await denial(send(unconfigured));
      assert.ok(!unconfigured.bodyUsed);
      const incomplete = { readServing: evidence.readServing } as ReviewPostEvidence;
      await denial(send(make(headers), req => handleReviewPost(req, incomplete)));
      await denial(send(make(grant), documented));
      await denial(send(make({ ...grant, [proofHeader]: commitment }), documented));
      await denial(send(make({ ...grant, [proofHeader]: commitment })));
      await denial(send(make(headers), req => handleReviewPost(req, { ...evidence, readServing: async () => null })));
      await denial(send(make(headers), req => handleReviewPost(req, { ...evidence, readServing: async () => {
        throw new Error([reference, grant.cookie, a, commitment].join(" "));
      } })));
      assert.ok(logs.every(log => log.mock.callCount() === 0));
      assert.equal(await db.buildReviewTicket.count(), before);
    });

    await t.test("only the original reference, proof, cookie, selector and publication work together", async () => {
      const { headers, grant } = first;
      const key = grant[launchHeader], other = second.grant[launchHeader];
      for (const patch of [
        { [proofHeader]: b }, { [referenceHeader]: second.reference },
        { [launchHeader]: other, cookie: grant.cookie.replace(key, other) },
        { cookie: second.grant.cookie.replace(other, key) },
      ]) await denial(send(make({ ...headers, ...patch }), documented));
      const req = make(headers);
      await denial(send(req, original => handleReviewPost(original, { ...evidence, readServing: async scope => {
        original.headers.set(referenceHeader, second.reference);
        ambient().set(referenceHeader, second.reference);
        return evidence.readServing(scope);
      } })));
      for (serving of [republished, { ...captured, buildId: "other" }]) {
        await denial(send(make(headers), documented));
      }
      serving = captured;
    });
    const current = await exchange(first.grant, documented, first.reference);
    await denial(send(make(first.headers), documented));
    assert.equal((await send(make(current))).status, 204);
    const other = await exchange(second.grant, documented, second.reference, b);
    const note = { ...current, [actionHeader]: "note" };
    const requestNote = (overrides: Overrides = {}, bytes = input) => make({ ...note, ...overrides }, endpoint, bytes);
    const save = (req: NextRequest) => send(req, original => handleReviewPost(original, {
      ...evidence, readLiveView: async (source, key, scope) => {
        assert.equal(source, req);
        return evidence.readLiveView(source, key, scope);
      },
    }));
    run(`INSERT INTO "BuildJob" (id,key,spec,approval,"updatedAt") VALUES ('job','work','{}','{"existing":true}',now())`);
    const work = () => Promise.all([db.buildJob.findMany(), db.buildMemoryEvent.findMany(), db.buildTalk.findMany(),
      db.buildNode.findMany(), db.buildControl.findMany(), db.buildEdge.findMany()]);
    const before = await work();
    const tickets = () => db.buildReviewTicket.findMany({ orderBy: { verifier: "asc" } });
    const originalTickets = await tickets();

    await t.test("matching live and serving observations cannot replace the original opening", async () => {
      for (const changed of [republished, { ...captured, buildId: "other" }]) {
        const readLiveView: ReviewPostEvidence["readLiveView"] = async () => ({ ...target, captured: changed });
        const attempt = () => send(requestNote(), req => handleReviewPost(req, { ...evidence, readLiveView }));
        await denial(attempt());
        serving = changed;
        await denial(attempt());
        serving = captured;
      }
      await denial(send(requestNote(), req => handleReviewPost(req, { ...evidence, readServing: async () => null })));
      await denial(send(requestNote(), req => handleReviewPost(req, { ...evidence, readLiveView: async () => null })));
      await denial(send(requestNote(), req => handleReviewPost(req, { ...evidence,
        readLiveView: async () => ({ ...target, captured, extra: true }) })));
      assert.equal(await db.buildReviewNote.count(), 0);
    });

    await t.test("disabled gates and the unconfigured Next route never read the note", async () => {
      delete process.env[enabled];
      const closed = requestNote();
      await rejected(closed);
      await denial(POST(closed), 404);
      await denial(documented(closed), 404);
      assert.ok(!closed.bodyUsed);
      process.env[enabled] = "1";
      const unconfigured = requestNote();
      await denial(send(unconfigured));
      assert.ok(!unconfigured.bodyUsed);
      assert.equal(await db.buildReviewNote.count(), 0);
    });

    await t.test("strict route, browser, cookie, tenant and note inputs", async () => {
      const invalid: Overrides[] = [
        { [actionHeader]: "Note" }, { [actionHeader]: "note, note" }, { [launchHeader]: null },
        { [launchHeader]: other[launchHeader] }, { [proofHeader]: null }, { cookie: location },
        { cookie: current.cookie.replace("=s.", "=g.") }, { cookie: current.cookie + "; " + current.cookie.split("; ")[1] },
        { cookie: current.cookie + "; __session=one; __session=two" }, { "x-studio-tenant": "other-location" },
        { host: "substo.com" }, { origin: "https://substo.com" }, { referer: origin + "/dearbuild" },
        { "sec-fetch-mode": "cors" }, { "x-dearbuild-review-publication": captured.at },
      ];
      for (const overrides of invalid) {
        const req = requestNote(overrides);
        await rejected(req);
        await denial(documented(req));
        assert.ok(!req.bodyUsed);
      }
      const mismatch = requestNote();
      ambient().set("cookie", other.cookie);
      await denial(save(mismatch));
      assert.ok(!mismatch.bodyUsed);
      for (const bytes of [body, input.padEnd(65537), '{"comment":"duplicate",' + input.slice(1),
        '{"publication":' + JSON.stringify(captured) + ',' + input.slice(1)]) {
        await denial(save(requestNote({}, bytes)));
      }
      await denial(save(requestNote({ "x-publication": captured.at })));
      await denial(save(requestNote({ "content-type": "text/plain" })));
      await denial(send(requestNote(), req => handleReviewPost(req, {
        ...evidence, readLiveView: async () => { throw new Error("private-capture"); },
      })));
      assert.equal(await db.buildReviewNote.count(), 0);
    });

    await t.test("capture loss during deferred commit hides the receipt until an exact explicit retry", async () => {
      run(`CREATE FUNCTION hold_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(9017); RETURN NEW; END $$;
        CREATE CONSTRAINT TRIGGER hold_receipt AFTER INSERT ON "BuildReviewNote" DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION hold_receipt()`);
      const req = requestNote();
      await denial(blocked("SELECT pg_advisory_xact_lock(9017)", () => save(req), async () => { live = false; }));
      run('DROP TRIGGER hold_receipt ON "BuildReviewNote"; DROP FUNCTION hold_receipt()');
      assert.ok(req.bodyUsed);
      assert.equal(await db.buildReviewNote.count(), 1);
      const row = await db.buildReviewNote.findFirstOrThrow();
      assert.equal(row.requestFingerprint, createHash("sha256").update(input).digest("hex"));
      await denial(save(requestNote()));
      live = true;
      for (const bytes of [input + " ", input.replace("é", "\\u00e9"), input.replace("Keep", "Edit")]) {
        await denial(save(requestNote({}, bytes)));
      }
      const receipt = await save(requestNote());
      assert.equal(receipt.status, 200);
      assert.deepEqual([...receipt.headers.keys()].sort(), ["cache-control", "content-type", "referrer-policy"]);
      assert.equal(receipt.headers.get("content-type"), "application/json");
      assert.equal(await receipt.text(), JSON.stringify({ eventId: prepared.eventId, recordedAt: row.recordedAt.toISOString() }));
      assert.equal(bindings.size, 1);
      assert.deepEqual(await tickets(), originalTickets);
      assert.deepEqual(await db.buildReviewNote.findMany(), [row]);
    });

    await t.test("changed launch, cookie, proof, sign-in or publication cannot write or recover", async () => {
      const renamed = current.cookie.replace(current[launchHeader], other[launchHeader]);
      for (const bytes of [input, prepare().body]) {
        await denial(save(requestNote({ [launchHeader]: other[launchHeader], cookie: renamed }, bytes)));
        await denial(save(requestNote({ cookie: other.cookie.replace(other[launchHeader], current[launchHeader]) }, bytes)));
        await denial(save(requestNote({ [proofHeader]: b }, bytes)));
        const saved = session.sessionId;
        session.sessionId = "different";
        await denial(save(requestNote({}, bytes)));
        session.sessionId = saved;
        await denial(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => save(requestNote({}, bytes)),
          async () => { session.actor = {}; }));
        session.actor = null;
        await denial(blocked('SELECT 1 FROM "BuildReviewTicket" FOR UPDATE', () => save(requestNote({}, bytes)),
          async () => { serving = republished; }));
        await denial(save(requestNote({}, bytes)));
        serving = captured;
      }
      // Changing only the selector, cookie secret or tab proof must each
      // produce a different capture binding, even before ticket validation.
      assert.equal(bindings.size, 4);
      await denial(save(requestNote({ ...other, [actionHeader]: "note" })));
      assert.equal(bindings.size, 5);
      assert.equal(await db.buildReviewNote.count(), 1);
    });

    await t.test("End and database expiry deny saves without starting or changing work", async () => {
      const next = prepare();
      const second = { ...other, [actionHeader]: "note" };
      const receipt = await save(requestNote(second, next.body));
      assert.equal(receipt.status, 200);
      const row = await db.buildReviewNote.findFirstOrThrow({ where: { eventId: next.eventId } });
      assert.deepEqual(await receipt.json(), { eventId: next.eventId, recordedAt: row.recordedAt.toISOString() });
      assert.equal((await send(make({ ...current, [actionHeader]: "end" }))).status, 204);
      await denial(save(requestNote()));
      await denial(save(requestNote({}, prepare().body)));
      run(`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp()-interval '10 minutes'`);
      await denial(save(requestNote(second, next.body)));
      await denial(save(requestNote(second, prepare().body)));
      assert.equal(await db.buildReviewNote.count(), 2);
      assert.deepEqual(await work(), before);
    });
  });

  await t.test("offline Chrome keeps two launches isolated in a shared HTTPS cookie jar", async t => {
    const browser = await chromium.launch({ channel: "chrome", args: [
      "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server",
    ] });
    t.after(() => browser.close());
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.addCookies([{ name: "active_location_id", value: locationId, url: origin, secure: true, httpOnly: true }]);
    const visits = new Map<string, boolean>();
    // Chromium interception runs before Host and Fetch Metadata are attached.
    // Supply those fields only. Use the actual Origin, Referer and cookies.
    await context.route("**/*", async route => {
      const http = route.request();
      if (http.url() === endpoint && http.method() === "POST") {
        const headers = await http.allHeaders();
        assert.ok(headers.origin === origin && headers.cookie && headers.referer && headers[proofHeader]);
        const req = new NextRequest(request({ headers: { host: "estio.co", ...metadata, ...headers }, body: http.postData() }));
        const response = await send(req);
        return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers) });
      }
      if (http.isNavigationRequest() && http.method() === "GET") {
        visits.set(http.url(), !!(await http.headerValue("cookie"))?.includes(prefix));
        return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Fixture</title>" });
      }
      return route.abort();
    });
    const opener = await context.newPage(), first = await context.newPage(), second = await context.newPage();
    await opener.goto(origin + "/dearbuild");
    for (const page of [first, second]) await page.goto(origin + "/studio/library");
    async function call(page: Page, action: string, proof: string, launch?: string, status = 204) {
      const result = await page.evaluate(async input => {
        const headers = new Headers({ "content-type": "application/json", "x-studio-tenant": input.locationId,
          "x-dearbuild-review-action": input.action, "x-dearbuild-review-proof": input.proof });
        if (input.launch) headers.set("x-dearbuild-review-launch", input.launch);
        const response = await fetch("/api/build/review", {
          method: "POST", mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store",
          referrerPolicy: "same-origin", body: input.body, headers,
        });
        return { status: response.status, launch: response.headers.get("x-dearbuild-review-launch"),
          private: !response.headers.has("set-cookie") && !document.cookie && !(await response.text()) };
      }, { action, proof, launch, body, locationId });
      assert.equal(result.status, status);
      assert.ok(result.private);
      return result.launch;
    }
    const cookies = async (url = endpoint) => (await context.cookies(url)).filter(c => c.name.startsWith(prefix));
    const one = await call(opener, "issue", a), two = await call(opener, "issue", b);
    assert.ok(one && two && one !== two);
    const grants = await cookies();
    assert.equal(grants.length, 2);
    for (const cookie of grants) {
      assert.ok(cookie.httpOnly && cookie.secure && cookie.sameSite === "Strict" && cookie.domain === "estio.co");
      assert.ok(cookie.path === "/api/build/review" && cookie.value.startsWith("g."));
    }
    // Measure actual outgoing cookies. Playwright's cookie listing uses a
    // broader path and subdomain filter than Chrome's network stack.
    const probe = await context.newPage();
    await probe.goto(origin + "/dearbuild");
    for (const url of [origin + "/api/build", origin + "/api/build/review-other", origin + "/studio/library",
      "https://www.estio.co/api/build/review", endpoint, endpoint + "/child"]) {
      await probe.goto(url);
      assert.equal(visits.get(url), url === endpoint || url === endpoint + "/child", url);
      assert.ok(await probe.evaluate(() => !document.cookie));
    }
    await probe.close();
    await call(second, "exchange", b, one, 403);
    await call(first, "exchange", a, one);
    await call(second, "exchange", b, two);
    const sessions = await cookies();
    assert.equal(sessions.length, 2);
    assert.ok(sessions.every(c => c.value.startsWith("s.") && c.httpOnly && c.secure && c.sameSite === "Strict"));
    await call(first, "check", a, one);
    await call(second, "end", b, one, 403);
    await call(first, "end", a, one);
    assert.equal((await cookies()).length, 1);
    await call(second, "check", b, two);
    await call(second, "end", b, two);
    assert.equal((await cookies()).length, 0);
  });
  assert.equal(network.mock.callCount(), 0);
});
