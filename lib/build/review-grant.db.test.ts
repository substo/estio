import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { inspect } from "node:util";
import { adminProject, BuildForbidden, getExternalProject, getWorkerBinding, type BuildProjectContext } from "./project-access";
import { endpoint, locationId, member, reviewFixture, team } from "./review-authority.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const proof = () => randomBytes(32).toString("hex");
const deny = (attempt: Promise<unknown>) => assert.rejects(attempt, (e: unknown) => {
  assert.ok(e instanceof BuildForbidden);
  assert.equal(e.message, "Operator required");
  assert.equal(e.cause, undefined);
  assert.equal(JSON.stringify(e), "{}");
  return true;
});

test("Library grants and sessions on disposable PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, pg, dir, socket, request, select, session, authority, admin, blocked } = await reviewFixture(t, bin!);
  const { issueReviewGrant, exchangeReviewGrant, checkReviewSession, endReviewSession } = authority;
  const { snapshot, mutateAsOperator } = await import("./store");
  const a = proof(), b = proof();
  const issue = async (tab = a) => (await issueReviewGrant(request(), tab)).take();
  const exchange = async (grant: string, tab = a) => (await exchangeReviewGrant(request(), tab, grant)).take();
  const check = (ticket: string, tab = a) => checkReviewSession(request(), tab, ticket);
  const end = (ticket: string, tab = a) => endReviewSession(request(), tab, ticket);
  const start = async () => exchange(await issue());
  const run = (statement: string) => sql("-c", statement);
  const reset = () => run('DELETE FROM "BuildReviewTicket"');
  const count = (kind: string) => db.buildReviewTicket.count({ where: { kind } });

  await t.test("no inferred membership, disclosure or authority outside Review", async () => {
    await deny(issue());
    run(member);
    for (const bad of ["A".repeat(64), a.slice(1), a + "0", "x".repeat(64), {}, [a], null]) {
      await deny(issue(bad as string));
    }
    const req = request();
    const delivery = await issueReviewGrant(req, a);
    await deny(issueReviewGrant(req, a));
    const grant = delivery.take();
    assert.throws(() => delivery.take(), BuildForbidden);
    const limited = await exchangeReviewGrant(request(), a, grant);
    const before = inspect(limited);
    const token = limited.take();
    assert.throws(() => limited.take(), BuildForbidden);
    assert.ok(token !== grant && !before.includes(token));
    const rows = await db.buildReviewTicket.findMany();
    assert.equal(rows.length, 1);
    assert.deepEqual(Object.keys(rows[0]).sort(), ["issuedAt", "kind", "openingDigest", "projectId", "verifier"]);
    assert.equal(rows[0].openingDigest, null);
    assert.equal(rows[0].kind, "session");
    assert.match(rows[0].verifier, /^[0-9a-f]{64}$/);
    for (const raw of [grant, token, a, locationId, session.sessionId, admin.internalUserId, admin.clerkUserId]) {
      assert.ok(!JSON.stringify(rows).includes(raw));
    }
    assert.equal(JSON.stringify(limited), "{}");
    assert.equal(JSON.stringify(delivery), "{}");
    const forgeries: unknown[] = [delivery, grant, limited, token, await check(token)];
    for (const value of forgeries) {
      assert.throws(() => adminProject(value as typeof admin, "read"), BuildForbidden);
      await deny(mutateAsOperator(value as typeof admin, async () => assert.fail()));
      await assert.rejects(snapshot(value as BuildProjectContext), /Invalid Build project/);
    }
    for (const value of [grant, token]) {
      const req = request({ headers: { authorization: "Bearer " + value } });
      assert.equal(getWorkerBinding(req), null);
      assert.equal(getExternalProject(req), null);
      await deny(issueReviewGrant(req, a));
    }
    assert.equal(await db.buildControl.count(), 0);
    assert.equal(await db.buildJob.count(), 0);
    assert.equal(await db.buildMemoryEvent.count(), 0);
    await end(token);
  });

  await t.test("one exchange wins, no replay, independent tab proof and explicit end", async () => {
    const grant = await issue(), other = await issue(b);
    await deny(exchange(grant, b));
    await deny(exchange(other, a));
    await deny(check(grant));
    await deny(end(grant));
    const race = await Promise.allSettled([exchange(grant), exchange(grant)]);
    const winners = race.filter(r => r.status === "fulfilled");
    assert.equal(winners.length, 1);
    assert.ok(race.some(r => r.status === "rejected" && r.reason instanceof BuildForbidden));
    const first = winners[0].value, second = await exchange(other, b);
    assert.equal(await count("grant"), 0);
    assert.equal(await count("session"), 2);
    await deny(exchange(grant));
    await deny(exchange(first));
    await deny(check(first, b));
    await deny(end(second));
    assert.equal(await check(first), undefined);
    const ends = await Promise.allSettled([end(first), end(first)]);
    assert.equal(ends.filter(r => r.status === "fulfilled").length, 1);
    await deny(check(first));
    await check(second, b);
    await end(second, b);
    assert.equal(await count("session"), 0);
  });

  await t.test("a waiting check sees a committed end, a waiting platform grant sees a new team", async () => {
    const token = await start();
    await deny(blocked('DELETE FROM "BuildReviewTicket"', () => check(token), async () => {}));
    await deny(end(token));
    await deny(blocked('SELECT 1 FROM "Location" FOR KEY SHARE', () => issue(), async tx => {
      for (const statement of team.split(";")) await tx.$executeRawUnsafe(statement);
    }));
    assert.equal(await db.buildReviewTicket.count(), 0);
    run('DELETE FROM "UserLocationRole"; DELETE FROM "_LocationToUser"');
  });

  await t.test("fresh session, actor, origin, environment, edition and exact target at every boundary", async () => {
    const token = await start(), grant = await issue();
    const saved = { ...session };
    const rejectAll = async (make = request) => {
      await deny(issueReviewGrant(make(), a));
      await deny(exchangeReviewGrant(make(), a, grant));
      await deny(checkReviewSession(make(), a, token));
      await deny(endReviewSession(make(), a, token));
    };
    for (const patch of [{ isAuthenticated: false }, { actor: {} }, { userId: "" }]) {
      Object.assign(session, patch);
      await rejectAll();
      Object.assign(session, saved);
    }
    for (const options of [{ headers: { origin: "https://substo.com" } }, { url: endpoint + "?x=1" },
      { body: '{"routeTemplate":"/studio/library/"}' }, { body: '{"routeTemplate":"/studio/library","projectId":"other"}' }]) {
      await rejectAll(() => request(options));
    }
    process.env.DEARBUILD_REVIEW_ENVIRONMENT = "preview";
    try { await rejectAll(); } finally { process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production"; }
    run(`UPDATE "BuildOrigin" SET "editionKey"='substo' WHERE origin='https://estio.co'`);
    await rejectAll();
    run(`UPDATE "BuildOrigin" SET "editionKey"='estio' WHERE origin='https://estio.co'`);
    session.sessionId = "other-session";
    const rejectBound = async (make = request) => {
      await deny(exchangeReviewGrant(make(), a, grant));
      await deny(checkReviewSession(make(), a, token));
      await deny(endReviewSession(make(), a, token));
    };
    await rejectBound();
    Object.assign(session, saved);
    select("other-location");
    await rejectBound(() => request({ headers: { "x-studio-tenant": "other-location" } }));
    select(locationId);
    run(`INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','other-clerk');
         INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','other','REVIEWER')`);
    session.userId = "other-clerk";
    await rejectBound();
    Object.assign(session, saved);
    run(team);
    await rejectBound(); // platform access cannot silently change to membership
  });

  await t.test("membership changes permanently invalidate tickets, team loss cannot substitute platform access", async () => {
    for (const statement of [
      `UPDATE "BuildProjectMember" SET "revokedAt"=now(); UPDATE "BuildProjectMember" SET "revokedAt"=NULL`,
      `UPDATE "BuildProjectMember" SET role='OWNER'`,
      `DELETE FROM "BuildProjectMember"; ${member}`,
      `UPDATE "UserLocationRole" SET "contactAccessScope"='LOCATION_WIDE'`,
      `DELETE FROM "UserLocationRole"; DELETE FROM "_LocationToUser"; ${team}`,
      `DELETE FROM "UserLocationRole"; DELETE FROM "_LocationToUser"`,
    ]) {
      const grant = await issue(), token = await start();
      run(statement);
      await deny(exchange(grant));
      await deny(check(token));
      await deny(end(token));
    }
    run(team);
    const token = await start();
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=now()`);
    await deny(check(token));
    await deny(issue());
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL`);
    await deny(check(token));
  });

  await t.test("database time, expiry after waiting, no extension and bounded cleanup", async () => {
    reset();
    const token = await start(), grant = await issue();
    const before = await db.buildReviewTicket.findMany({ orderBy: { kind: "asc" } });
    await check(token);
    assert.deepEqual(await db.buildReviewTicket.findMany({ orderBy: { kind: "asc" } }), before);
    run(`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp() + interval '1 minute'`);
    await deny(exchange(grant));
    await deny(check(token));
    run(`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp() - interval '10 minutes'`);
    await deny(check(token));
    await deny(end(token));
    await deny(exchange(grant));
    run(`INSERT INTO "BuildReviewTicket" SELECT 'estio-pilot', lpad(i::text,64,'0'), 'grant',
      clock_timestamp() - interval '11 minutes' FROM generate_series(1,40) i`);
    const fresh = await issue();
    assert.equal(await db.buildReviewTicket.count(), 11);
    run(`DELETE FROM "BuildReviewTicket" WHERE "issuedAt" < now() - interval '1 minute'`);
    await deny(blocked('SELECT 1 FROM "BuildReviewTicket" FOR UPDATE', () => exchange(fresh), async tx => {
      await tx.$executeRaw`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp() - interval '30 seconds'`;
    }));
    assert.equal(await count("session"), 0);
  });

  await t.test("expiry while waiting for the final membership lock rolls back the exchange", async () => {
    reset();
    const grant = await issue();
    run(`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp() - interval '29 seconds'`);
    await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => exchange(grant), async tx => {
      await tx.$executeRaw`SELECT pg_sleep(1.05)`;
    }));
    assert.equal(await count("grant"), 1);
    assert.equal(await count("session"), 0);
  });

  await t.test("final locks veto all four operations after waits, including rollback of consumption", async () => {
    reset();
    await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => issue(), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET role='OWNER'`;
    }));
    assert.equal(await db.buildReviewTicket.count(), 0);
    for (const action of ["exchange", "check", "end"]) {
      const current = action === "exchange" ? await issue() : await start();
      await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', async () => {
        if (action === "exchange") await exchange(current);
        else if (action === "check") await check(current);
        else await end(current);
      }, async tx => {
        await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
      }));
      assert.equal(await count(action === "exchange" ? "grant" : "session"), 1);
      run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL`);
      reset();
    }
  });

  await t.test("abort before commit rolls back, interrupted delivery after commit cannot replay", async () => {
    const grant = await issue();
    const abort = new AbortController();
    const interrupted = () => exchangeReviewGrant(new Request(request(), { signal: abort.signal }), a, grant);
    await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', interrupted, async () => abort.abort()));
    assert.equal(await count("grant"), 1);
    assert.equal(await count("session"), 0);
    run(`CREATE FUNCTION hold_session() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9015); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_session AFTER INSERT ON "BuildReviewTicket" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION hold_session()`);
    const late = new AbortController();
    await deny(blocked("SELECT pg_advisory_xact_lock(9015)",
      () => exchangeReviewGrant(new Request(request(), { signal: late.signal }), a, grant), async tx => {
        assert.deepEqual(await tx.$queryRaw`SELECT 1 FROM "BuildProjectMember" FOR UPDATE SKIP LOCKED`, []);
        late.abort();
      }));
    run('DROP TRIGGER hold_session ON "BuildReviewTicket"; DROP FUNCTION hold_session()');
    assert.equal(await count("grant"), 0);
    assert.equal(await count("session"), 1);
    await deny(exchange(grant));
  });

  await t.test("deferred database failure never returns a secret or burns the original grant", async () => {
    reset();
    const grant = await issue();
    run(`CREATE FUNCTION reject_ticket() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture private-session'; END $$;
      CREATE CONSTRAINT TRIGGER reject_ticket AFTER INSERT ON "BuildReviewTicket" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION reject_ticket()`);
    await deny(exchange(grant));
    await deny(issue());
    assert.equal(await count("grant"), 1);
    assert.equal(await count("session"), 0);
    run('DROP TRIGGER reject_ticket ON "BuildReviewTicket"; DROP FUNCTION reject_ticket()');
    const token = await exchange(grant);
    await check(token);
    await end(token);
  });

  await t.test("in-place custom restore cannot revive a spent grant or an ended session", async () => {
    const token = await start(), grant = await issue();
    const dump = dir + "/review.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    await end(token);
    await end(await exchange(grant));
    assert.equal(await db.buildReviewTicket.count(), 0);
    // This is the disposable fixture's own socket-only cluster.
    await db.$disconnect();
    pg("pg_restore", ...socket, "--clean", "-e", "-d", "postgres", dump);
    assert.equal(await count("grant"), 1);
    assert.equal(await count("session"), 1);
    await deny(exchange(grant));
    await deny(check(token));
    run('TRUNCATE public."BuildReviewTicket"');
    assert.equal(await db.buildReviewTicket.count(), 0);
    const fresh = await start();
    await check(fresh);
    run(`UPDATE "BuildProjectMember" SET role=role`);
    await deny(check(fresh));
  });
});
