import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createSecretKey, randomBytes } from "node:crypto";
import test from "node:test";
import { inspect } from "node:util";
import { cookiePrefix, launchHeader } from "../auth/dearbuild-review-http";
import { BuildForbidden } from "./project-access";
import type { Publication } from "./release-publication";
import { locationId, member, origin, reviewFixture, team } from "./review-authority.test.fixture";
import type { LaunchDependencies, ReadLaunchAdmission } from "./review-launch-evidence";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const random = (size = 32) => randomBytes(size).toString("hex");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const deny = (attempt: Promise<unknown>) => assert.rejects(attempt, (e: unknown) =>
  e instanceof BuildForbidden && e.message === "Operator required" && !e.cause);
const page = { path: "/studio/library", searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const first: Publication = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  slot: "blue", at: "2026-12-20T13:00:00.123456+00:00" };
const repeated = { ...first, at: "2026-12-20T13:00:00.123457+00:00" };
const actionHeader = "x-dearbuild-review-action", proofHeader = "x-dearbuild-review-proof";
const selection = "active_location_id=" + locationId;
const fetchHeaders = { "sec-fetch-mode": "same-origin", "sec-fetch-site": "same-origin",
  "sec-fetch-dest": "empty", cookie: selection };
const commitment = (seed: string) => hash("library-v1:" + seed);
type HeadersPatch = Record<string, string | null>;

test("disconnected Library reservations on PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, pg, socket, dir, blocked, request, ambient, session, select, authority } = await reviewFixture(t, bin!);
  const { handleReviewPost } = await import("./review-post");
  const local = new AsyncLocalStorage<Headers>();
  t.mock.method(require("next/headers"), "headers", async () => local.getStore() ?? ambient());
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  const run = (query: string) => sql("-Atc", query).toString().trim();
  const reset = () => run('TRUNCATE "BuildReviewLaunch", "BuildReviewTicket"');
  const state = (seed: string) => run(`SELECT state FROM "BuildReviewLaunch" WHERE commitment='${commitment(seed)}'`);
  assert.equal(run("SHOW listen_addresses"), "");
  const keyBytes = randomBytes(32);
  const original = random(16);
  let generation = original, serving = first;
  const target = { origin, routeTemplate: page.path, view: "saved-sources" } as const;
  const current = () => ({ ...target, serving });
  const locks: string[] = [];
  function deps(action: "begin" | "cancel" | "collect" | "render" | "exchange", seed = ""): LaunchDependencies {
    return { key: createSecretKey(keyBytes), read: async (scope, tx) => {
      assert.ok(Object.isFrozen(scope));
      assert.deepEqual(scope, { projectId: "estio-pilot", reviewerId: "private-admin", locationId, origin,
        environment: "production", edition: "estio", routeTemplate: page.path });
      if (tx) {
        await tx.$queryRaw`SELECT 1 FROM effects FOR SHARE`;
        locks.push(action);
      }
      const common = { ...current(), method: "POST", generation, open: true } as const;
      return action === "render"
        ? { ...common, action, originalTarget: page.path, rendered: serving, initialDocument: true,
          form: "reserved=" + commitment(seed) + "\r\n" }
        : { ...common, action, originalTarget: "/api/build/review" };
    } };
  }
  function fetchAction<T>(action: "begin" | "cancel" | "collect", body: string,
    operation: (req: Request) => Promise<T>, patch: HeadersPatch = {}) {
    const req = request({ headers: { ...fetchHeaders, [actionHeader]: action,
      referer: origin + (action === "collect" ? page.path : "/dearbuild"),
      "content-type": "text/plain;charset=UTF-8", "content-length": String(body.length), ...patch }, body });
    return local.run(new Headers(req.headers), () => operation(req));
  }
  const begin = (seed: string, evidence = deps("begin"), patch: HeadersPatch = {}) =>
    fetchAction("begin", "library-v1:" + commitment(seed), req => authority.beginLibraryReviewLaunch(req, evidence), patch);
  const cancel = (seed: string) => fetchAction("cancel", "library-v1:" + commitment(seed),
    req => authority.cancelLibraryReviewLaunch(req, deps("cancel")));
  const collect = (seed: string, id: string, evidence = deps("collect")) => fetchAction("collect", id + ":" + seed,
    req => authority.collectLibraryReviewLaunch(req, evidence));
  function render(seed: string, evidence = deps("render", seed), patch: Record<string, string> = {}, facts = page) {
    const h = new Headers({ host: "estio.co", origin, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", "sec-fetch-dest": "document", cookie: selection,
      referer: origin + "/dearbuild", "content-type": "text/plain", "content-length": "75", ...patch });
    return local.run(h, () => authority.renderLibraryReviewLaunch(facts, evidence));
  }
  async function pending(seed: string) {
    await begin(seed);
    const id = await render(seed);
    assert.ok(id);
    return id;
  }
  function change(evidence: LaunchDependencies, patch: object): LaunchDependencies {
    return { ...evidence, read: async (...args) => ({ ...await evidence.read(...args), ...patch }) as
      NonNullable<Awaited<ReturnType<ReadLaunchAdmission>>> };
  }

  await t.test("disabled, unapproved and ambiguous requests fail without a row", async () => {
    const seed = random();
    delete process.env[enabled];
    await deny(begin(seed));
    process.env[enabled] = "1";
    await deny(begin(seed));
    run(member);
    const badRequests: HeadersPatch[] = [{ [proofHeader]: random() }, { [launchHeader]: random(16) }, { "x-generation": original },
      { "x-dearbuild-review-document": random() }, { "sec-fetch-site": null }, { "x-studio-tenant": "other-location" },
      { cookie: selection + "; " + selection }, { origin: "https://substo.com" }, { "next-action": "x" },
      { referer: origin + page.path }, { "content-length": "74" }, { "sec-fetch-mode": "cors" },
      { "x-estio-initial-document": "1" }, { "x_forwarded_host": "estio.co" }, { "x-render-id": random(16) }];
    for (const patch of badRequests) {
      await deny(begin(seed, deps("begin"), patch));
    }
    for (const body of ["library-v2:" + random(), "library-v1:" + "A".repeat(64), "library-v1:" + random() + "\n"]) {
      await deny(fetchAction("begin", body, req => authority.beginLibraryReviewLaunch(req, deps("begin")), { "content-length": "75" }));
    }
    await deny(begin(seed, deps("cancel")));
    await deny(begin(seed, change(deps("begin"), { open: false })));
    await deny(begin(seed, { ...deps("begin"), read: async () => { throw new Error(seed); } }));
    assert.equal(await db.buildReviewLaunch.count(), 0);
  });

  await t.test("one Begin, render and collection win, then only generation-bound document Exchange works", async () => {
    const seed = random();
    const starts = await Promise.allSettled([begin(seed), begin(seed)]);
    assert.equal(starts.filter(v => v.status === "fulfilled").length, 1);
    const ids = await Promise.all([render(seed), render(seed, deps("render", seed), { "sec-fetch-user": "?1" })]);
    const id = ids.find(v => v !== null);
    assert.ok(id);
    assert.match(id, /^[0-9a-f]{32}$/);
    assert.equal(ids.filter(Boolean).length, 1);
    await deny(collect(random(), id));
    await deny(collect(seed, random(16)));
    const replies = await Promise.allSettled([collect(seed, id), collect(seed, id)]);
    const winner = replies.find(v => v.status === "fulfilled");
    assert.ok(winner);
    assert.equal(replies.filter(v => v.status === "fulfilled").length, 1);
    const printed = inspect(winner.value);
    const reference = winner.value.take();
    assert.match(reference, /^[a-f0-9]{64}$/);
    assert.throws(() => winner.value.take(), BuildForbidden);
    assert.equal(JSON.stringify(winner.value), "{}");
    assert.ok(!printed.includes(reference));
    await deny(begin(seed));
    await deny(collect(seed, id));
    assert.equal(await render(seed), null);
    const stored = JSON.stringify([await db.buildReviewLaunch.findMany(), await db.buildReviewTicket.findMany()]);
    for (const value of [seed, reference, keyBytes.toString("hex"), session.sessionId, session.userId,
      locationId, "private-admin", first.at, generation]) assert.ok(!stored.includes(value));
    const proof = random();
    const issue = request({ headers: { ...fetchHeaders, [actionHeader]: "issue", referer: origin + "/dearbuild",
      [proofHeader]: hash("dearbuild.review.document.v1:" + reference + ":" + proof) } });
    const evidence = { readServing: async () => current(), readLiveView: async () => null };
    const grant = await handleReviewPost(issue, evidence);
    assert.equal(grant.status, 204);
    const launch = grant.headers.get(launchHeader)!;
    const exchange = () => request({ headers: { ...fetchHeaders, [actionHeader]: "exchange", [launchHeader]: launch,
      [proofHeader]: proof, "x-dearbuild-review-document": reference, referer: origin + page.path,
      cookie: selection + "; " + grant.headers.get("set-cookie")!.split(";")[0] } });
    const redeem = () => authority.exchangeReservedLibraryReviewDocument(exchange(), reference, deps("exchange").read);
    await deny(authority.exchangeLibraryReviewDocument(exchange(), reference, evidence.readServing));
    generation = random(16);
    await deny(redeem());
    generation = original;
    serving = repeated;
    await deny(redeem());
    serving = first;
    const token = (await redeem()).take();
    await deny(redeem());
    assert.equal(await db.buildReviewTicket.count(), 1);
    const check = request({ headers: { ...fetchHeaders, [actionHeader]: "check", [launchHeader]: launch,
      [proofHeader]: proof, referer: origin + page.path, cookie: selection + "; " + cookiePrefix + launch + "=s." + token } });
    assert.equal((await handleReviewPost(check, evidence)).status, 204);
    const { captureCorrelation, launchProof } = await import("./review-document-evidence");
    const note = request({ headers: { ...fetchHeaders, [actionHeader]: "note", [launchHeader]: launch,
      [proofHeader]: proof, referer: origin + page.path, cookie: selection + "; " + cookiePrefix + launch + "=s." + token } });
    assert.equal(await authority.readLibraryReviewOpening(note, captureCorrelation(token, launchProof(launch, proof)),
      { projectId: "estio-pilot", reviewerId: "private-admin", locationId, origin,
        environment: "production", edition: "estio", routeTemplate: page.path }, evidence.readServing), null);
    for (const stage of ["begin", "render", "collect", "exchange"]) assert.ok(locks.includes(stage));
    reset();
  });

  await t.test("cancellation serializes before Begin, during rendering and against Collect", async () => {
    const early = random();
    await cancel(early);
    await deny(begin(early));
    await deny(cancel(early));
    const racing = random();
    const [, cancelled] = await Promise.allSettled([begin(racing), cancel(racing)]);
    assert.equal(cancelled.status, "fulfilled");
    assert.equal(state(racing), "cancelled");
    assert.equal(await render(racing), null);
    const started = random();
    await begin(started);
    const [id] = await Promise.all([render(started), cancel(started)]);
    assert.equal(state(started), "cancelled");
    if (id) await deny(collect(started, id));
    const ready = random(), delivery = await pending(ready);
    const results = await Promise.allSettled([cancel(ready), collect(ready, delivery)]);
    assert.equal(results.filter(v => v.status === "fulfilled").length, 1);
    await deny(collect(ready, delivery));
    await deny(begin(ready));
    reset();
  });

  await t.test("no GET, conflicting navigation, filtered view, mixed evidence or cross-scope fallback", async () => {
    const seed = random();
    await begin(seed);
    for (const patch of [{ method: "GET" }, { originalTarget: page.path + "?" }, { initialDocument: false },
      { rendered: repeated }, { extra: seed }, { action: "begin" }, { form: "review=" + commitment(seed) + "\r\n" }]) {
      assert.equal(await render(seed, change(deps("render", seed), patch)), null);
    }
    const badNavigation: Record<string, string>[] = [{ "sec-fetch-user": "?0" }, { rsc: "1" }, { "next-action": "x" }, { referer: origin + "/" }];
    for (const patch of badNavigation) {
      assert.equal(await render(seed, deps("render", seed), patch), null);
    }
    assert.equal(await render(seed, deps("render", seed), {}, { ...page, searchParams: { q: "" } }), null);
    const saved = session.sessionId;
    session.sessionId = "other-session";
    await deny(cancel(seed));
    await deny(begin(seed));
    assert.equal(await render(seed), null);
    session.sessionId = saved;
    serving = repeated;
    assert.equal(await render(seed), null);
    serving = first;
    generation = random(16);
    assert.equal(await render(seed), null);
    generation = original;
    const id = await render(seed, deps("render", seed), { "sec-fetch-user": "?1" });
    assert.ok(id);
    serving = repeated;
    await deny(collect(seed, id));
    serving = first;
    generation = random(16);
    await deny(collect(seed, id));
    generation = original;
    session.sessionId = "other-session";
    await deny(collect(seed, id));
    session.sessionId = saved;
    session.actor = {};
    await deny(collect(seed, id));
    session.actor = null;
    select("other-location");
    await deny(collect(seed, id));
    select(locationId);
    await deny(collect(seed, id, { ...deps("collect"), key: createSecretKey(randomBytes(32)) }));
    run(team);
    await deny(collect(seed, id));
    run('DELETE FROM "_LocationToUser"; DELETE FROM "UserLocationRole"');
    run('UPDATE "BuildProjectMember" SET "revokedAt"=now()');
    await deny(collect(seed, id));
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await deny(collect(seed, id));
    await deny(begin(seed));
    assert.equal(state(seed), "pending");
    reset();
  });

  await t.test("waits cannot outlast expiry, revocation or the original publication", async () => {
    const seed = random();
    await begin(seed);
    const lock = 'SELECT 1 FROM "BuildReviewLaunch" FOR UPDATE';
    assert.equal(await blocked(lock, () => render(seed), async tx => {
      await tx.$executeRaw`UPDATE "BuildReviewLaunch" SET "createdAt"=clock_timestamp()-interval '4 seconds'`;
    }), null);
    await deny(begin(seed));
    assert.equal(await db.buildReviewTicket.count(), 0);
    reset();
    const id = await pending(seed);
    await deny(blocked('SELECT 1 FROM "BuildReviewTicket" FOR UPDATE', () => collect(seed, id), async tx => {
      await tx.$executeRaw`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp()-interval '30 seconds'`;
    }));
    assert.equal(state(seed), "pending");
    run(`UPDATE "BuildReviewLaunch" SET "createdAt"="createdAt"-interval '31 seconds',
      "renderedAt"="renderedAt"-interval '31 seconds'`);
    await deny(collect(seed, id));
    reset();
    const next = await pending(seed);
    await deny(blocked(lock, () => collect(seed, next), async () => { serving = repeated; }));
    serving = first;
    await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => collect(seed, next), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
    }));
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    assert.equal(state(seed), "pending");
    reset();
  });

  await t.test("failed commit restores the reservation, lost replies leave successful operations spent", async () => {
    const seed = random();
    await begin(seed);
    await deny(begin(seed));
    run(`CREATE FUNCTION refuse_launch() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture private-session'; END $$;
      CREATE CONSTRAINT TRIGGER refuse_launch AFTER INSERT ON "BuildReviewTicket" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION refuse_launch()`);
    assert.equal(await render(seed), null);
    assert.equal(state(seed), "reserved");
    assert.equal(await db.buildReviewTicket.count(), 0);
    run('DROP TRIGGER refuse_launch ON "BuildReviewTicket"; DROP FUNCTION refuse_launch()');
    const id = await render(seed);
    assert.ok(id);
    assert.equal(await render(seed), null);
    const evidence = deps("collect");
    let locked = false;
    await deny(collect(seed, id, { ...evidence, read: async (scope, tx) => {
      if (locked && !tx) throw new Error(seed);
      if (tx) locked = true;
      return evidence.read(scope, tx);
    } }));
    assert.equal(state(seed), "collected");
    await deny(collect(seed, id));
    await deny(begin(seed));
    reset();
  });

  await t.test("late evidence loss withholds Begin and render replies without resetting their deadlines", async () => {
    function interrupted(evidence: LaunchDependencies): LaunchDependencies {
      let locked = false;
      return { ...evidence, read: async (scope, tx) => {
        if (tx) locked = true;
        else if (locked) return null;
        return evidence.read(scope, tx);
      } };
    }
    const a = random(), b = random();
    await deny(begin(a, interrupted(deps("begin"))));
    assert.equal(state(a), "reserved");
    await deny(begin(a));
    await cancel(a);
    await begin(b);
    assert.equal(await render(b, interrupted(deps("render", b))), null);
    assert.equal(state(b), "pending");
    assert.equal(await render(b), null);
    await deny(begin(b));
    await cancel(b);
    reset();
  });

  await t.test("crossed launches and an absent document ticket cannot release a reference", async () => {
    const a = random(), b = random();
    const [one, two] = await Promise.all([pending(a), pending(b)]);
    await deny(collect(a, two));
    await deny(collect(b, one));
    await collect(a, one);
    run('TRUNCATE "BuildReviewTicket"');
    await deny(collect(b, two));
    assert.equal(state(b), "pending");
    reset();
  });

  await t.test("capacity includes tombstones, pending deliveries and bounded cleanup", async () => {
    const seed = random();
    await begin(seed);
    run(`INSERT INTO "BuildReviewLaunch" ("projectId",commitment,binding,state,"createdAt","renderId","renderedAt")
      SELECT 'estio-pilot',lpad(i::text,64,'0'),repeat('c',64),'pending',now(),lpad(i::text,32,'0'),now()
      FROM generate_series(1,32) i`);
    assert.equal(await render(seed), null);
    run(`UPDATE "BuildReviewLaunch" SET state='cancelled' WHERE state='pending'`);
    assert.ok(await render(seed));
    run(`INSERT INTO "BuildReviewLaunch" ("projectId",commitment,binding,state)
      SELECT 'estio-pilot',lpad(i::text,64,'0'),repeat('d',64),'cancelled' FROM generate_series(33,127) i`);
    await deny(begin(random()));
    await cancel(seed);
    run(`UPDATE "BuildReviewLaunch" SET "createdAt"=now()-interval '11 minutes' WHERE "renderId" IS NULL`);
    await begin(random());
    assert.equal(await db.buildReviewLaunch.count(), 97);
    reset();
  });

  await t.test("restart preserves tombstones and restore cannot revive a collected delivery", async () => {
    const spent = random(), cancelled = random();
    await cancel(cancelled);
    const id = await pending(spent);
    const dump = dir + "/launch.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    await collect(spent, id);
    await db.$disconnect();
    pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-m", "fast", "-w", "restart");
    assert.equal(run("SHOW listen_addresses"), "");
    await deny(begin(spent));
    await deny(begin(cancelled));
    await deny(collect(spent, id));
    await db.$disconnect();
    pg("pg_restore", ...socket, "--clean", "-e", "-d", "postgres", dump);
    assert.equal(state(spent), "pending");
    await deny(collect(spent, id));
    await deny(begin(cancelled));
    reset();
    assert.equal(await db.buildReviewLaunch.count(), 0);
    assert.equal(await db.buildReviewTicket.count(), 0);
    const fresh = random();
    await collect(fresh, await pending(fresh));
  });
});
