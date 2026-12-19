import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, createSecretKey, randomBytes } from "node:crypto";
import test from "node:test";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { cookiePrefix, launchHeader, reviewHeaders } from "../auth/dearbuild-review-http";
import type { Publication } from "./release-publication";
import { body, locationId, member, origin, reviewFixture } from "./review-authority.test.fixture";
import { reviewNoteDetail } from "./review-history-api";
import type { ReadLaunchAdmission, ReservedNoteEvidence } from "./review-launch-evidence";
import { prepareLibraryReviewNote } from "./review-note";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const random = (size = 32) => randomBytes(size).toString("hex");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const commitment = (seed: string) => hash("library-v1:" + seed);
const actionHeader = "x-dearbuild-review-action", proofHeader = "x-dearbuild-review-proof";
const referenceHeader = "x-dearbuild-review-document";
const selection = "active_location_id=" + locationId;
const opener = origin + "/dearbuild";
const page = { path: "/studio/library", searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const first: Publication = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  slot: "blue", at: "2026-12-20T13:00:00.123456+00:00" };
const repeated = { ...first, at: "2026-12-20T13:00:00.123457+00:00" };
type Patch = Record<string, string | null>;
type Action = "begin" | "cancel" | "collect" | "issue" | "exchange" | "check" | "end" | "note";

test("reserved Library launch through the private middleware and handler", { skip: !bin }, async t => {
  const { createRouteMatcher } = await import("@clerk/nextjs/server");
  const { db, sql, blocked, request, ambient, select, session, authority } = await reviewFixture(t, bin!);
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  let decorate = "", visits = 0;
  Object.assign(require("@clerk/nextjs/server"), {
    createRouteMatcher,
    clerkMiddleware: (callback: (auth: () => Promise<typeof session>, req: NextRequest) => Promise<Response>) =>
      async (req: NextRequest) => {
        visits++;
        const response = await callback(async () => session, req);
        if (decorate) response.headers.set(decorate, "private");
        return response;
      },
  });
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  delete process.env[enabled];
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  const { default: middleware, config } = await import("../../middleware");
  const { POST } = await import("../../app/api/build/review/route");
  const { handleReviewPost } = await import("./review-post");
  type Evidence = Parameters<typeof handleReviewPost>[1];
  const key = createSecretKey(randomBytes(32));
  const original = random(16);
  let generation = original, serving = first;
  const target = { origin, routeTemplate: page.path, view: "saved-sources" } as const;
  const legacy = { readServing: async () => ({ ...target, serving }), readLiveView: async () => null };
  const locks = new Set<string>();
  function evidence(action: Action | "render", seed = "") {
    const read: ReadLaunchAdmission = async (scope, tx) => {
      assert.ok(Object.isFrozen(scope));
      assert.equal(scope.locationId, locationId);
      assert.equal(scope.reviewerId, "private-admin");
      if (tx) {
        await tx.$queryRaw`SELECT 1 FROM effects FOR SHARE`;
        locks.add(action);
      }
      const common = { ...target, serving, method: "POST", generation, open: true } as const;
      if (action === "render") return { ...common, action, originalTarget: page.path, initialDocument: true,
        rendered: serving, form: "reserved=" + commitment(seed) + "\r\n" };
      if (action === "begin" || action === "cancel" || action === "collect" || action === "exchange") {
        return { ...common, action, originalTarget: "/api/build/review" };
      }
      return null; // Issue, Check and End use the existing ticket authority.
    };
    return { mode: "reserved", key, read } as const;
  }
  function make(action: Action, bytes = body, patch: Patch = {}) {
    const plain = action === "begin" || action === "cancel" || action === "collect";
    return new NextRequest(request({ body: bytes, headers: {
      "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin", "sec-fetch-dest": "empty",
      cookie: selection, referer: action === "begin" || action === "cancel" || action === "issue" ? opener : origin + page.path,
      [actionHeader]: action, "content-type": plain ? "text/plain;charset=UTF-8" : "application/json",
      "content-length": String(Buffer.byteLength(bytes)), ...patch,
    } }));
  }
  const start = (seed: string, action: "begin" | "cancel" = "begin", patch: Patch = {}) =>
    make(action, "library-v1:" + commitment(seed), patch);
  const collect = (seed: string, id: string, patch: Patch = {}) => make("collect", id + ":" + seed, patch);
  async function edge(req: NextRequest) {
    assert.ok(unstable_doesMiddlewareMatch({ config, url: req.url }));
    const response = await middleware(req, undefined);
    assert.ok(response);
    assert.ok(!req.bodyUsed && !response.headers.has("location") && !response.headers.has("set-cookie"));
    return response;
  }
  async function send(req: NextRequest, deps: Evidence = evidence(req.headers.get(actionHeader) as Action)) {
    const before = visits;
    assert.equal((await edge(req)).status, 200);
    assert.equal(visits, before + 1);
    const response = deps === null ? await POST(req) : await handleReviewPost(req, deps);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    return response;
  }
  async function empty(result: Promise<Response>, status = 204) {
    const response = await result;
    assert.equal(response.status, status);
    assert.equal(response.body, null);
    assert.deepEqual([...response.headers], [...new Headers(reviewHeaders)]);
  }
  const deny = (result: Promise<Response>) => empty(result, 403);
  function render(seed: string) {
    request({ headers: { "x-studio-tenant": null, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", "sec-fetch-dest": "document",
      referer: opener, cookie: selection, "content-type": "text/plain", "content-length": "75" },
      body: "reserved=" + commitment(seed) + "\r\n" });
    return authority.renderLibraryReviewLaunch(page, evidence("render", seed));
  }
  async function pending(seed: string, deps: Evidence = evidence("begin")) {
    await empty(send(start(seed), deps));
    const id = await render(seed);
    assert.ok(id && /^[0-9a-f]{32}$/.test(id));
    return id;
  }
  async function receive(seed: string, id: string, deps: Evidence = evidence("collect")) {
    const result = await send(collect(seed, id, { cookie: selection + "; " + cookiePrefix + random(16) + "=s." + random() }), deps);
    assert.equal(result.status, 200);
    assert.deepEqual([...result.headers], [...new Headers({ ...reviewHeaders, "content-type": "text/plain" })]);
    const reference = await result.text();
    assert.ok(/^[0-9a-f]{64}$/.test(reference));
    return reference;
  }
  function credential(result: Response, launch: string, kind: "g" | "s") {
    assert.equal(result.status, 204);
    assert.equal(result.body, null);
    assert.deepEqual([...result.headers.keys()].sort(), ["cache-control", "referrer-policy", "set-cookie",
      ...(kind === "g" ? [launchHeader] : [])]);
    const cookies = result.headers.getSetCookie();
    assert.equal(cookies.length, 1);
    const [pair, attributes] = cookies[0].split("; Path=");
    assert.equal(attributes, "/api/build/review; Max-Age=" + (kind === "g" ? 30 : 600) + "; Secure; HttpOnly; SameSite=Strict");
    assert.ok(pair.startsWith(cookiePrefix + launch + "=" + kind + ".") && /^[0-9a-f]{64}$/.test(pair.split(".")[1]));
    return selection + "; " + pair;
  }
  async function issue(reference: string, deps: Evidence = evidence("issue")) {
    const proof = random();
    const digest = hash("dearbuild.review.document.v1:" + reference + ":" + proof);
    const response = await send(make("issue", body, { [proofHeader]: digest }), deps);
    const launch = response.headers.get(launchHeader);
    assert.ok(launch && /^[0-9a-f]{32}$/.test(launch));
    return { [proofHeader]: proof, [launchHeader]: launch, cookie: credential(response, launch, "g"), [referenceHeader]: reference };
  }

  await t.test("disabled, unconfigured, mixed dependencies and missing authority disclose nothing", async () => {
    const seed = random();
    await empty(edge(start(seed)), 404);
    await empty(handleReviewPost(start(seed), evidence("begin")), 404);
    process.env[enabled] = "1";
    for (const action of ["begin", "cancel", "collect"] as const) {
      const req = action === "collect" ? collect(seed, random(16)) : start(seed, action);
      await deny(send(req, null));
      assert.ok(!req.bodyUsed);
    }
    const deps = evidence("begin");
    for (const candidate of [legacy, { ...deps, ...legacy }, { ...deps, key: createSecretKey(randomBytes(31)) },
      { ...deps, read: null }, { mode: "reserved" }, { ...deps, mode: "other" }]) {
      const req = start(seed);
      await deny(send(req, candidate as Evidence));
      assert.ok(!req.bodyUsed);
    }
    await deny(send(start(seed)));
    assert.equal(await db.buildReviewLaunch.count(), 0);
    sql("-c", member);
    for (decorate of ["set-cookie", "x-middleware-set-cookie", "location", "x-middleware-rewrite"]) {
      await empty(edge(start(seed)), 404);
    }
    decorate = "";
  });

  await t.test("Edge and Node reject aliases, duplicate credentials, controls and wrong purposes before reading", async () => {
    const before = visits;
    const seed = random();
    const bad: Patch[] = [{ [actionHeader]: "begin, begin" }, { [actionHeader]: "Begin" }, { [proofHeader]: random() },
      { [launchHeader]: random(16) }, { [referenceHeader]: random() }, { "x_dearbuild_review_action": "begin" },
      { "x-session-id": random() }, { "x-location-id": locationId }, { "x-studio-tenant": locationId + ", " + locationId },
      { "x-studio-tenant": "other-location" }, { cookie: selection + "; " + selection },
      { cookie: selection + "; __session=one; __session=two" }, { "x-dearbuild-review-mode": "reserved" },
      { "x-estio-review-launch": random(16) }, { "x-estio-review-action": "begin" }, { "x-protocol": "reserved" },
      { "x-real-host": "estio.co" }, { "x-grant-secret": random() }, { "x-estio-action-hop": "first" },
      { "x-generation": original }, { "x-estio-initial-document": "1" }, { "x-render-id": random(16) },
      { "x-middleware-request-x-studio-tenant": locationId }, { "x_forwarded_host": "estio.co" },
      { "x-forwarded-proto": "http" }, { "x-forwarded-port": "80" }, { origin: "https://substo.com" },
      { authorization: "Bearer " + seed }, { "sec-fetch-site": null }, { "sec-fetch-user": "?1" },
      { "sec-fetch-mode": "cors" }, { "sec-fetch-dest": "document" }, { "next-action": "x" }, { rsc: "1" },
      { accept: "text/x-component" }, { "content-length": null }, { "content-length": "75, 75" },
      { "transfer-encoding": "chunked" }, { "content-type": "text/plain" }, { "content-encoding": "gzip" }];
    for (const patch of bad) {
      for (const action of ["begin", "cancel", "collect"] as const) {
        const req = action === "collect" ? collect(seed, random(16), patch) : start(seed, action, patch);
        await empty(edge(req), 404);
        await deny(handleReviewPost(req, evidence(action)));
        assert.ok(!req.bodyUsed);
      }
    }
    for (const req of [start(seed, "cancel", { referer: origin + page.path }), start(seed, "begin", { referer: opener + "?" }),
      collect(seed, random(16), { referer: opener })]) await empty(edge(req), 404);
    assert.equal(visits, before);
    for (const name of ["content-length", "content-type", "x-studio-tenant", actionHeader, "x-estio-generation", "cookie"]) {
      const req = start(seed);
      ambient().set(name, "changed");
      await deny(send(req));
      assert.ok(!req.bodyUsed);
    }
    for (const bytes of ["library-v2:" + seed, "library-v1:" + "A".repeat(64), "reserved=" + seed + "\r\n",
      "library-v1:" + seed.slice(1), "library-v1:" + seed + "\n", "\uFEFFlibrary-v1:" + seed, body]) {
      await deny(send(make("begin", bytes, { "content-length": "75" })));
    }
    assert.equal(await db.buildReviewLaunch.count(), 0);
  });

  await t.test("Cancel before Begin, after Begin and after render prevents delivery and reuse", async () => {
    for (const stage of ["absent", "begun", "pending"]) {
      const seed = random();
      if (stage !== "absent") await empty(send(start(seed)));
      const id = stage === "pending" ? await render(seed) : null;
      if (stage === "pending") assert.ok(id);
      await empty(send(start(seed, "cancel")));
      await deny(send(start(seed)));
      await deny(send(start(seed, "cancel")));
      assert.equal(await render(seed), null);
      if (id) await deny(send(collect(seed, id)));
    }
  });

  await t.test("swapped deliveries and references, wrong protocol, replay, Check, closed Note and End", async () => {
    const a = random(), b = random();
    const one = await pending(a), two = await pending(b);
    await deny(send(start(a)));
    assert.equal(await render(a), null);
    const abort = new AbortController();
    const interrupted = new NextRequest(collect(a, one), { signal: abort.signal });
    abort.abort();
    await deny(send(interrupted));
    assert.ok(!interrupted.bodyUsed);
    await deny(send(collect(a, two)));
    await deny(send(collect(b, one)));
    for (const bytes of [one + "-" + a, one + ":" + "A".repeat(64), one + ":" + a + "\n"]) {
      await deny(send(make("collect", bytes, { "content-length": "97" })));
    }
    const reference = await receive(a, one), other = await receive(b, two);
    assert.ok(reference !== other);
    await deny(send(collect(a, one)));
    await deny(send(start(a, "cancel")));
    const grant = await issue(reference);
    const old = await issue(reference, legacy);
    await deny(send(make("exchange", body, old)));
    await deny(send(make("exchange", body, grant), legacy));
    await deny(send(make("exchange", body, grant), null));
    const invalid: Patch[] = [{ [referenceHeader]: other }, { [referenceHeader]: null }, { [proofHeader]: random() },
      { "x-generation": original }, { "x-session-id": random() }];
    for (const patch of invalid) {
      await deny(send(make("exchange", body, { ...grant, ...patch })));
    }
    const extra = '{"reserved":true,' + body.slice(1);
    await deny(send(make("issue", extra, { [proofHeader]: random() })));
    await deny(send(make("exchange", extra, grant)));
    const result = await send(make("exchange", body, grant));
    const launch = grant[launchHeader];
    const verified = { [proofHeader]: grant[proofHeader], [launchHeader]: launch, cookie: credential(result, launch, "s") };
    await deny(send(make("exchange", body, grant)));
    const renamed = "0" + launch.slice(1);
    await deny(send(make("check", body, { ...verified, [launchHeader]: renamed,
      cookie: verified.cookie.replace(launch, renamed) }), null));
    await deny(send(make("check", body, verified), legacy));
    await deny(send(make("end", body, verified), null));
    await deny(send(make("check", extra, verified)));
    await deny(send(make("end", extra, verified)));
    await empty(send(make("check", body, verified)));
    const note = make("note", body, verified);
    await deny(send(note));
    assert.ok(!note.bodyUsed);
    assert.equal(await db.buildReviewNote.count(), 0);
    const ended = await send(make("end", body, verified));
    assert.equal(ended.status, 204);
    assert.equal(ended.body, null);
    assert.deepEqual(ended.headers.getSetCookie(), [cookiePrefix + launch +
      "=; Path=/api/build/review; Max-Age=0; Secure; HttpOnly; SameSite=Strict"]);
    await deny(send(make("end", body, verified)));
    await deny(send(make("check", body, verified)));
    assert.deepEqual(locks, new Set(["begin", "cancel", "render", "collect", "exchange"]));
  });

  await t.test("a session-only ticket cannot enter the reserved path", async () => {
    const proof = random();
    const grant = await send(make("issue", body, { [proofHeader]: proof }), null);
    const launch = grant.headers.get(launchHeader)!;
    const exchange = { [proofHeader]: proof, [launchHeader]: launch, cookie: credential(grant, launch, "g") };
    await deny(send(make("exchange", body, exchange)));
    const result = await send(make("exchange", body, exchange), null);
    const current = { ...exchange, cookie: credential(result, launch, "s") };
    await deny(send(make("check", body, current)));
    await deny(send(make("end", body, current)));
    await empty(send(make("check", body, current), null));
  });

  await t.test("original session, active Location, publication and generation stay bound", async () => {
    const seed = random(), id = await pending(seed);
    const signedIn = session.sessionId;
    session.sessionStatus = "pending";
    await deny(send(make("issue", body, { [proofHeader]: random() })));
    await deny(send(collect(seed, id)));
    session.sessionStatus = "active";
    session.actor = {};
    await deny(send(collect(seed, id)));
    session.actor = null;
    session.sessionId = "other-session";
    await deny(send(start(seed, "cancel")));
    await deny(send(collect(seed, id)));
    session.sessionId = signedIn;
    select("other-location");
    await deny(send(collect(seed, id)));
    select(locationId);
    serving = repeated;
    await deny(send(collect(seed, id)));
    serving = first;
    const grant = await issue(await receive(seed, id));
    generation = random(16);
    await deny(send(make("exchange", body, grant)));
    generation = original;
    serving = repeated;
    await deny(send(make("exchange", body, grant)));
    serving = first;
    session.sessionId = "other-session";
    await deny(send(make("exchange", body, grant)));
    session.sessionId = signedIn;
    const result = await send(make("exchange", body, grant));
    const check = { [launchHeader]: grant[launchHeader], [proofHeader]: grant[proofHeader],
      cookie: credential(result, grant[launchHeader], "s") };
    session.sessionId = "other-session";
    await deny(send(make("check", body, check)));
    await deny(send(make("end", body, check)));
    session.sessionId = signedIn;
    await empty(send(make("check", body, check)));
  });

  await t.test("lost responses after commit cannot release a second reference or cookie, even on reader errors", async t => {
    const logs = (["log", "warn", "error", "info", "debug"] as const).map(method => t.mock.method(console, method, () => {}));
    function lose(action: "begin" | "collect" | "exchange", secret: string) {
      let locked = false;
      const deps = evidence(action);
      const read: ReadLaunchAdmission = async (scope, tx) => {
        if (tx) locked = true;
        else if (locked) throw new Error(secret);
        return deps.read(scope, tx);
      };
      return { ...deps, read };
    }
    const seed = random();
    await deny(send(start(seed), lose("begin", seed)));
    await deny(send(start(seed)));
    await empty(send(start(seed, "cancel")));
    const next = random(), id = await pending(next);
    await deny(send(collect(next, id), lose("collect", next)));
    assert.equal((await db.buildReviewLaunch.findFirstOrThrow({ where: { renderId: id } })).state, "collected");
    await deny(send(collect(next, id)));
    const last = random();
    const grant = await issue(await receive(last, await pending(last)));
    const count = () => db.buildReviewTicket.count({ where: { kind: "session" } });
    const before = await count();
    await deny(send(make("exchange", body, grant), lose("exchange", JSON.stringify(grant))));
    assert.equal(await count(), before + 1);
    await deny(send(make("exchange", body, grant)));
    assert.ok(logs.every(log => log.mock.callCount() === 0));
  });

  await t.test("reserved Note from a fresh owner launch through End and private history", async t => {
    sql("-c", `UPDATE "BuildProjectMember" SET role='OWNER'`);
    const unavailable: ReservedNoteEvidence = { readAdmission: async () => null, readCapture: async () => null };
    const complete = (action: Action, note = unavailable) => ({ ...evidence(action), note });
    const seed = random();
    const reference = await receive(seed, await pending(seed, complete("begin")), complete("collect"));
    const grant = await issue(reference, complete("issue"));
    const launch = grant[launchHeader], proof = grant[proofHeader];
    const cookie = credential(await send(make("exchange", body, grant), complete("exchange")), launch, "s");
    const tab = { [launchHeader]: launch, [proofHeader]: proof, cookie };
    await empty(send(make("check", body, tab), complete("check")));

    // The synthetic observer records the exchange and prepared draft before
    // any Note request exists. Never derive either value from the inbound POST.
    const sessionKey = cookie.split("=s.")[1];
    const sessionBinding = createHmac("sha256", Buffer.from(sessionKey, "hex"))
      .update("dearbuild.review.capture.v1:" + hash("dearbuild.review.http.v1:" + launch + ":" + proof)).digest("hex");
    const draft = { comment: " Keep Café 📝\r\n ", goal: "Keep both lines",
      selection: { kind: "page", routeTemplate: page.path, viewportClass: "wide" } } as const;
    const prepared = prepareLibraryReviewNote(draft)!;
    const sample = { ...target, sessionBinding, generation: original, captured: first, requestFingerprint: hash(prepared.body) };
    const note = (patch: Patch = {}, bytes = prepared.body) => make("note", bytes, { ...tab, ...patch });
    const readAdmission: ReservedNoteEvidence["readAdmission"] = async (scope, tx) => {
      assert.ok(Object.isFrozen(scope));
      assert.equal(scope.locationId, locationId);
      assert.equal(scope.reviewerId, "private-admin");
      if (tx) await tx.$queryRaw`SELECT 1 FROM effects FOR SHARE`;
      return { ...target, method: "POST", originalTarget: "/api/build/review", action: "note", open: true, generation, serving };
    };
    function readers(source: Request, observed = sample): ReservedNoteEvidence {
      return { readAdmission, readCapture: async (req, scope) =>
        req === source && req.bodyUsed && Object.isFrozen(scope) ? observed : null };
    }
    const save = (req: NextRequest, pair = readers(req)) => send(req, complete("note", pair));

    await t.test("disabled switches, protocol confusion and evidence headers fail before body reads", async () => {
      const req = note();
      delete process.env[enabled];
      await empty(edge(req), 404);
      await empty(handleReviewPost(req, complete("note", readers(req))), 404);
      assert.ok(!req.bodyUsed);
      process.env[enabled] = "1";
      const deps = complete("note", readers(req));
      for (const invalid of [null, legacy, evidence("note"), { ...deps, key: undefined }, { ...deps, read: null },
        { ...deps, mode: "document" }, { ...deps, ...legacy }, { ...legacy, note: deps.note }, { ...legacy, readAdmission },
        { ...deps, ...deps.note }, { ...deps, note: undefined }, { ...deps, note: null }, { ...deps, note: { readAdmission } },
        { ...deps, note: { readCapture: deps.note.readCapture } }, { ...deps, note: { ...deps.note, readCapture: 1 } },
        { ...deps, note: { ...deps.note, ...legacy } }, { ...deps, note: Object.create(deps.note) }]) {
        await deny(send(req, invalid as Evidence));
        assert.ok(!req.bodyUsed);
      }
      await deny(handleReviewPost(req, undefined as unknown as Evidence));
      assert.ok(!req.bodyUsed);
      const mixed = make("issue", body, { [proofHeader]: random() });
      await deny(send(mixed, { ...legacy, note: deps.note }));
      assert.ok(!mixed.bodyUsed);
      for (const action of ["begin", "issue"] as const) {
        const input = action === "begin" ? start(random()) : make(action, body, { [proofHeader]: random() });
        await deny(send(input, { ...complete(action), note: { readAdmission } } as Evidence));
        assert.ok(!input.bodyUsed);
      }
      for (const name of ["x-dearbuild-review-mode", referenceHeader, "x-estio-generation", "x-publication",
        "x-session-binding", "x-request-fingerprint", "x-capture", "x-protocol", "sec-fetch-user", "rsc"]) {
        for (const ambientOnly of [false, true]) {
          const input = note(ambientOnly ? {} : { [name]: "claimed" });
          if (ambientOnly) ambient().set(name, "claimed");
          await deny(handleReviewPost(input, complete("note", readers(input))));
          assert.ok(!input.bodyUsed);
        }
      }
      const renamed = "0" + launch.slice(1);
      const wrongMode = note({ [launchHeader]: renamed, cookie: cookie.replace(launch, renamed) });
      await deny(save(wrongMode));
      assert.ok(!wrongMode.bodyUsed);
      const missing = note({ cookie: selection });
      await empty(edge(missing), 404);
      await deny(handleReviewPost(missing, complete("note", readers(missing))));
      assert.ok(!missing.bodyUsed);
    });

    async function rejectStaleEvidence() {
      await deny(save(note({ cookie: cookie.replace(sessionKey, random()) })));
      await deny(save(note({ [proofHeader]: random() })));
      await deny(save(note({}, prepared.body + " ")));
      for (const observed of [{ ...sample, captured: repeated }, { ...sample, generation: random(16) },
        { ...sample, sessionBinding: random() }]) {
        const req = note();
        await deny(save(req, readers(req, observed)));
      }
      for (const [next, release] of [[random(16), first], [original, repeated]] as const) {
        generation = next;
        serving = release;
        const req = note();
        await deny(save(req, readers(req, { ...sample, generation, captured: serving })));
      }
      generation = original;
      serving = first;
      const req = note();
      await deny(blocked('SELECT 1 FROM "BuildReviewTicket" FOR UPDATE', () => save(req), async () => {
        session.sessionStatus = "pending";
      }));
      session.sessionStatus = "active";
    }

    await t.test("new generation, republication, stale capture and early abort cannot insert", async () => {
      await rejectStaleEvidence();
      const early = new AbortController();
      const req = new NextRequest(note(), { signal: early.signal });
      await deny(blocked('SELECT 1 FROM "BuildReviewTicket" FOR UPDATE', () => save(req), async () => early.abort()));
      assert.equal(await db.buildReviewNote.count(), 0);
    });

    await t.test("abort after commit loses the receipt, then only an exact retry recovers it", async () => {
      const late = new AbortController();
      const req = new NextRequest(note(), { signal: late.signal });
      let locked = false;
      await deny(save(req, { ...readers(req), async readAdmission(scope, tx) {
        if (tx) locked = true;
        else if (locked) late.abort();
        return readAdmission(scope, tx);
      } }));
      assert.ok(locked && req.signal.aborted);
      const saved = await db.buildReviewNote.findFirstOrThrow();
      assert.equal(saved.eventId, prepared.eventId);
      assert.equal(saved.requestFingerprint, sample.requestFingerprint);
      await rejectStaleEvidence();
      const changed = note({}, prepared.body + " ");
      await deny(save(changed, readers(changed, { ...sample, requestFingerprint: hash(prepared.body + " ") })));
      const response = await save(note());
      assert.equal(response.status, 200);
      assert.deepEqual([...response.headers], [...new Headers({ ...reviewHeaders, "content-type": "application/json" })]);
      assert.deepEqual(await response.json(), { eventId: prepared.eventId, recordedAt: saved.recordedAt.toISOString() });
      assert.deepEqual(await db.buildReviewNote.findMany(), [saved]);
    });

    await t.test("a competing End wins the ticket lock and blocks receipt recovery", async t => {
      const context = new AsyncLocalStorage<Headers>();
      t.mock.method(require("next/headers"), "headers", async () => context.getStore());
      const end = make("end", body, tab);
      const retry = note();
      let pendingRetry!: Promise<Response>;
      const ended = await blocked('SELECT 1 FROM "BuildReviewTicket" FOR UPDATE',
        () => context.run(end.headers, () => send(end, complete("end"))), async tx => {
          pendingRetry = context.run(retry.headers, () => save(retry));
          void pendingRetry.catch(() => {});
          for (let i = 0; i < 200; i++) {
            const waiting = await tx.$queryRaw<unknown[]>`
              SELECT 1 FROM pg_locks a, pg_locks b WHERE NOT a.granted AND NOT b.granted
                AND pg_backend_pid() = ANY(pg_blocking_pids(a.pid)) AND a.pid = ANY(pg_blocking_pids(b.pid))`;
            if (waiting.length) return;
            await new Promise(resolve => setTimeout(resolve, 10));
          }
          assert.fail("Note did not queue behind End");
        });
      assert.equal(ended.status, 204);
      assert.deepEqual(ended.headers.getSetCookie(), [cookiePrefix + launch +
        "=; Path=/api/build/review; Max-Age=0; Secure; HttpOnly; SameSite=Strict"]);
      await deny(pendingRetry);
    });
    await deny(save(note()));
    await deny(send(make("check", body, tab), complete("check")));

    await t.test("the original owner can read one saved note without starting work", async t => {
      const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", previous = process.env[memory];
      t.after(() => { if (previous === undefined) delete process.env[memory]; else process.env[memory] = previous; });
      process.env[memory] = "1";
      delete process.env[enabled];
      select();
      session.sessionId = "fresh-owner-session";
      const { POST: owner } = await import("../../app/api/build/product-memory/route");
      const req = new NextRequest(request({ url: origin + "/api/build/product-memory", headers: {
        "x-studio-tenant": null, "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin", "sec-fetch-dest": "empty",
        "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      }, body: JSON.stringify({ action: "read-review-note", eventId: prepared.eventId }) }));
      assert.equal((await edge(req)).status, 200);
      const result = await owner(req);
      assert.equal(result.status, 200);
      assert.equal(result.headers.get("cache-control"), "private, no-store");
      const saved = await db.buildReviewNote.findFirstOrThrow();
      assert.deepEqual(reviewNoteDetail.parse(await result.json()), { ...draft, eventId: prepared.eventId, origin,
        recordedAt: saved.recordedAt.toISOString(), edition: "estio", environment: "production",
        release: { revision: first.revision, buildId: first.buildId } });
      assert.equal(await db.buildReviewNote.count(), 1);
      assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildMemoryEvent.count(),
        db.buildReviewNoteAssociation.count(), db.buildReviewGuidanceConsent.count(), db.buildRoutingInbox.count(),
        db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count()]), Array(8).fill(0));
    });
  });
  assert.equal(network.mock.callCount(), 0);
});
