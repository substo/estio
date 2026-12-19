import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { BuildForbidden, adminProject, getAdminProject, projectForDatabaseOperator } from "./project-access";
import type { ReviewAuthority } from "./review-authority";
import { body, endpoint, locationId, member, origin, reviewFixture, team } from "./review-authority.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const deny = (promise: Promise<unknown>) => assert.rejects(promise, (e: unknown) => {
  assert.ok(e instanceof BuildForbidden);
  assert.equal(e.message, "Operator required");
  assert.equal(JSON.stringify(e), "{}");
  assert.equal(e.cause, undefined);
  return true;
});
type Tx = Prisma.TransactionClient;
const stage = async (tx: Tx) => { await tx.$executeRaw`UPDATE effects SET n = n + 1`; };

test("Estio Library Review authority on disposable PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, admin, session, request, select, ambient, authority } = await reviewFixture(t, bin!);
  const { getReviewAuthority: authorize, withReviewAuthority: run } = authority;
  const attempt = async (req = request(), operation = stage) => run(req, await authorize(req), operation);
  const count = async () => (await db.$queryRaw<{ n: number }[]>`SELECT n FROM effects`)[0].n;
  const change = (statement: string) => sql("-c", statement);

  await t.test("workspace needs neither Location nor membership, Review needs both", async () => {
    select();
    assert.ok(await getAdminProject());
    await deny(authorize(request()));
    select(locationId);
    const req = request();
    await deny(authorize(req));
    assert.equal(req.bodyUsed, false);
    change(`INSERT INTO "User" VALUES ('different','estio','PLATFORM_ADMIN','different-clerk');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','different','OWNER')`);
    await deny(authorize(request()));
    change(`DELETE FROM "BuildProjectMember"; DELETE FROM "User" WHERE id='different'`);
    change(member);
    for (const ids of [[], ["stale"], ["foreign"], ["other-location"], [locationId, locationId]]) {
      select(...ids);
      await deny(authorize(request()));
    }
    select(locationId);
    await attempt(); // Estio platform access to the selected Location.
    change(team);
    await attempt(); // The administrator's actual MEMBER path.
    change(`UPDATE "BuildProjectMember" SET role = 'OWNER'`);
    await attempt();
    change(`UPDATE "BuildProjectMember" SET role = 'REVIEWER'`);
    assert.equal(await count(), 3);
  });

  await t.test("only the exact first-party request or matching Caddy forwarding reaches Review", async () => {
    const proxy = { "x-forwarded-host": "estio.co", "x-forwarded-proto": "https" };
    for (const url of ["http://localhost:3001", "https://127.0.0.1:3002"]) {
      await attempt(request({ url: url + "/api/build/review", headers: { ...proxy, "sec-fetch-site": "same-origin" } }));
    }
    const before = await count();
    for (const method of ["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]) await deny(authorize(request({ method, body: null })));
    for (const url of ["https://substo.com", "https://customer.example", "http://estio.co", "https://estio.co:9443",
      "https://www.estio.co", "https://localhost.evil:3001", "http://localhost:8080", "ftp://localhost:3001"]) {
      await deny(authorize(request({ url: url + "/api/build/review", headers: proxy })));
    }
    for (const url of ["http://localhost:3001/api/build/review", endpoint + "#", endpoint + "?",
      endpoint + "?projectId=estio-pilot", endpoint + "?x=1", endpoint + "/", origin + "/api/build"]) {
      await deny(authorize(request({ url })));
    }
    const bad: Record<string, string | null>[] = [
      { host: null }, { host: "estio.co:443" }, { host: "estio.co." }, { host: "clerk.estio.co" },
      { host: "substo.com", ...proxy }, { host: "www.estio.co", origin: "https://www.estio.co" },
      { origin: null }, { origin: "null" }, { origin: origin + "/" }, { origin: origin + ":443" },
      { origin: "https://substo.com" }, { origin: "https://user@estio.co" }, { origin: origin + ", " + origin },
      { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" },
      { "x-forwarded-host": "estio.co, other.example" }, { "x-forwarded-host": "other.example" },
      { "x-forwarded-proto": "http" }, { "x-forwarded-port": "80" }, { forwarded: "host=other.example" },
      { "x-studio-tenant": null }, { "x-studio-tenant": "other-location" }, { authorization: "Bearer private" },
      { "x-dearbuild-project": "estio-pilot" }, { project_id: "other" }, { "x-build-edition": "estio" },
      { "x-review-environment": "production" }, { "x-location-id": locationId }, { "x-review-project-id": "other" },
    ];
    for (const headers of bad) await deny(authorize(request({ headers })));
    for (const key of ["host", "origin", "x-studio-tenant", "x-forwarded-host"]) {
      const req = request();
      ambient().set(key, "other.example");
      await deny(authorize(req));
    }
    process.env.SUBSTO_APP_HOSTS = "estio.co";
    try { await deny(authorize(request())); } finally { delete process.env.SUBSTO_APP_HOSTS; }
    for (const value of [undefined, "", "staging", "Production", " production"]) {
      if (value === undefined) delete process.env.DEARBUILD_REVIEW_ENVIRONMENT;
      else process.env.DEARBUILD_REVIEW_ENVIRONMENT = value;
      await deny(authorize(request()));
    }
    process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production";
    assert.equal(await count(), before);
  });

  await t.test("strict bounded body has one exact route and no override fields", async () => {
    for (const routeTemplate of [null, "/studio", "/studio/library/", "/studio/library?q=1", "/studio/library#x",
      "/studio/%6cibrary", "//estio.co/studio/library", origin + "/studio/library"]) {
      await deny(authorize(request({ body: JSON.stringify({ routeTemplate }) })));
    }
    for (const key of ["projectId", "actor", "locationId", "origin", "edition", "sessionId", "environment"]) {
      await deny(authorize(request({ body: JSON.stringify({ ...JSON.parse(body), [key]: "private" }) })));
    }
    for (const input of ["", "{}", null, "null", "{", "[]", '{"routeTemplate":"bad",' + body.slice(1),
      body.padEnd(65537), new Uint8Array([0xff])]) await deny(authorize(request({ body: input })));
    await deny(authorize(request({ headers: { "content-type": "text/plain" } })));
  });

  await t.test("a slow body cannot outlive the session or replace an active membership", async () => {
    const saved = { ...session };
    for (const revoke of [
      () => { session.sessionId = "replacement"; },
      () => change(`DELETE FROM "BuildProjectMember"; ${member}`),
    ]) {
      let pulled = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled = true;
          revoke();
          controller.enqueue(new TextEncoder().encode(body));
          controller.close();
        },
      }, { highWaterMark: 0 });
      await deny(authorize(request({ body: stream })));
      assert.equal(pulled, true);
      Object.assign(session, saved);
    }
  });

  await t.test("real session, account, Studio profile and project registration are independent", async () => {
    const saved = { ...session };
    for (const patch of [{ actor: {} }, { userId: "" }, { sessionId: null }, { sessionId: "  " },
      { userId: "foreign" }, { isAuthenticated: false }, { tokenType: "api_key" }]) {
      Object.assign(session, saved, patch);
      const req = request();
      await deny(authorize(req));
      assert.equal(req.bodyUsed, false);
    }
    Object.assign(session, saved);
    const conditions = [
      [`UPDATE "User" SET "platformRole"='STANDARD'`, `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`],
      [`UPDATE "User" SET "authRealm"='substo'`, `UPDATE "User" SET "authRealm"='estio'`],
      [`UPDATE "Location" SET "authRealm"='substo' WHERE id='private-location'`, `UPDATE "Location" SET "authRealm"='estio' WHERE id='private-location'`],
      [`UPDATE "BuildProjectMember" SET "revokedAt"=now()`, `UPDATE "BuildProjectMember" SET "revokedAt"=NULL`],
      [`UPDATE "BuildOrigin" SET environment='staging' WHERE "editionKey"='estio'`, `UPDATE "BuildOrigin" SET environment='production'`],
      [`UPDATE "BuildOrigin" SET "editionKey"='substo'`, `UPDATE "BuildOrigin" SET "editionKey"='estio' WHERE origin='https://estio.co'`],
      [`DELETE FROM "BuildOrigin" WHERE "editionKey"='estio'`, `INSERT INTO "BuildOrigin" VALUES ('estio-pilot','estio','production','https://estio.co')`],
      [`INSERT INTO studio.platform_profile_deletions VALUES ('estio','clerk')`, `DELETE FROM studio.platform_profile_deletions`],
      [`ALTER TABLE studio.platform_profile_deletions RENAME TO unavailable`, `ALTER TABLE studio.unavailable RENAME TO platform_profile_deletions`],
    ];
    for (const [disable, restore] of conditions) {
      change(disable);
      try { await deny(authorize(request())); } finally { change(restore); }
    }
    change(`INSERT INTO studio.platform_profile_deletions VALUES ('substo','clerk')`);
    await attempt();
  });

  await t.test("opaque request-bound identity cannot become an operator or survive copying or reuse", async () => {
    const req = request(), context = await authorize(req);
    assert.ok(Object.isFrozen(context));
    assert.deepEqual(Reflect.ownKeys(context), []);
    assert.equal(JSON.stringify(context), "{}");
    assert.throws(() => adminProject(context as unknown as typeof admin, "write"), BuildForbidden);
    let calls = 0;
    const record = async () => { calls++; };
    for (const forged of [null, undefined, "private-admin", admin, projectForDatabaseOperator(), { ...context },
      Object.create(context), new Proxy(context, {}), JSON.parse(JSON.stringify(context))]) {
      await deny(run(req, forged as ReviewAuthority, record));
    }
    await deny(run(request(), context, record));
    assert.equal(calls, 0);
    assert.equal(await run(req, context, record), undefined);
    await deny(run(req, context, record));
    assert.equal(calls, 1);
  });

  await t.test("stale authority fails before work even after restoring the same values", async () => {
    for (const replace of [
      `DELETE FROM "BuildProjectMember"; ${member}`,
      `UPDATE "User" SET "platformRole"='STANDARD'; UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`,
      `UPDATE "BuildEdition" SET key=key WHERE key='estio'`,
      `UPDATE "BuildOrigin" SET origin=origin WHERE "editionKey"='estio'`,
      `UPDATE "Location" SET name=name WHERE id='private-location'`,
      `DELETE FROM "UserLocationRole"; DELETE FROM "_LocationToUser"; ${team}`,
    ]) {
      const req = request(), context = await authorize(req);
      change(replace);
      let called = false;
      await deny(run(req, context, async () => { called = true; }));
      assert.equal(called, false);
    }
  });

  await t.test("session, Location and host changes veto the original request", async () => {
    const saved = { ...session };
    for (const patch of [{ sessionId: "another" }, { actor: {} }, { userId: "" }]) {
      const req = request(), context = await authorize(req);
      Object.assign(session, patch);
      let called = false;
      await deny(run(req, context, async () => { called = true; }));
      assert.equal(called, false);
      Object.assign(session, saved);
    }
    const before = await count();
    for (const changeRequest of [
      () => { session.sessionId = "replacement"; },
      () => { session.actor = {}; },
      () => select("other-location"),
      () => ambient().set("host", "substo.com"),
      () => { process.env.DEARBUILD_REVIEW_ENVIRONMENT = "preview"; },
    ]) {
      await deny(attempt(request(), async tx => { await stage(tx); changeRequest(); }));
      Object.assign(session, saved);
      select(locationId);
      process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production";
    }
    await deny(attempt(request(), async tx => { await stage(tx); throw new Error("private-session"); }));
    assert.equal(await count(), before);
  });

  // Observe an actual blocked statement before changing authority. Use the same
  // blocker transaction for the change so premature authority locks fail quickly.
  async function blocked(lock: string, operation: () => Promise<void>, during: (tx: Tx) => Promise<void>) {
    let result!: Promise<void>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
      await tx.$executeRawUnsafe(lock);
      result = operation();
      void result.catch(() => {});
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) return during(tx);
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Review did not wait for the fixture lock");
    });
    return result;
  }

  await t.test("a blocked operation rolls back after revocation, same-key replacement or account reassignment", async () => {
    const before = await count();
    const changes = [
      [`UPDATE "User" SET "platformRole"='STANDARD'`, `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`],
      [`UPDATE "User" SET "authRealm"='substo'`, `UPDATE "User" SET "authRealm"='estio'`],
      [`UPDATE "User" SET "clerkId"='old';
        INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk');
        INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','replacement','OWNER')`,
       `DELETE FROM "BuildProjectMember" WHERE "userId"='replacement'; DELETE FROM "User" WHERE id='replacement';
        UPDATE "User" SET "clerkId"='clerk'`],
      [`UPDATE "BuildProjectMember" SET "revokedAt"=now()`, `UPDATE "BuildProjectMember" SET "revokedAt"=NULL`],
      [`DELETE FROM "BuildProjectMember"; ${member}`, ""],
      [`UPDATE "BuildProjectMember" SET role='OWNER'`, `UPDATE "BuildProjectMember" SET role='REVIEWER'`],
      [`UPDATE "BuildOrigin" SET environment='preview'`, `UPDATE "BuildOrigin" SET environment='production'`],
      [`UPDATE "BuildEdition" SET key=key WHERE key='estio'`, ""],
      [`UPDATE "Location" SET "authRealm"='substo' WHERE id='private-location'`, `UPDATE "Location" SET "authRealm"='estio' WHERE id='private-location'`],
      [`DELETE FROM "UserLocationRole"`, `INSERT INTO "UserLocationRole" VALUES ('team','private-admin','private-location','MEMBER','ASSIGNED_ONLY')`],
      [`DELETE FROM "_LocationToUser"`, `INSERT INTO "_LocationToUser" VALUES ('private-location','private-admin')`],
      [`INSERT INTO studio.platform_profile_deletions VALUES ('estio','clerk')`, `DELETE FROM studio.platform_profile_deletions WHERE app='estio'`],
    ];
    for (const [mutation, restore] of changes) {
      try {
        await deny(blocked("SELECT * FROM effects FOR UPDATE", () => attempt(), async tx => {
          for (const statement of mutation.split(";")) await tx.$executeRawUnsafe(statement);
        }));
        assert.equal(await count(), before, mutation);
      } finally { if (restore) change(restore); }
    }
    await attempt();
    assert.equal(await count(), before + 1);
  });

  await t.test("final locks wait for a competing revocation and check the committed result", async () => {
    const before = await count();
    await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => attempt(), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
    }));
    change(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL`);
    await deny(blocked("SELECT pg_advisory_xact_lock(hashtextextended('platform-youtube:estio:clerk',0))", () => attempt(), async tx => {
      await tx.$executeRaw`INSERT INTO studio.platform_profile_deletions VALUES ('estio','clerk')`;
    }));
    change(`DELETE FROM studio.platform_profile_deletions WHERE app='estio'`);
    assert.equal(await count(), before);
  });

  await t.test("during deferred commit all original rows and the exact profile stay protected", async () => {
    change(`CREATE FUNCTION hold_commit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9011); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_commit AFTER UPDATE ON effects DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION hold_commit()`);
    const before = await count();
    await blocked("SELECT pg_advisory_xact_lock(9011)", () => attempt(), async tx => {
      for (const source of ['"User"', '"BuildProjectMember"', '"BuildEdition" WHERE key=\'estio\'',
        '"BuildOrigin" WHERE "editionKey"=\'estio\'', '"Location" WHERE id=\'private-location\'',
        '"UserLocationRole"', '"_LocationToUser"']) {
        assert.deepEqual(await tx.$queryRawUnsafe(`SELECT 1 FROM ${source} FOR UPDATE SKIP LOCKED`), [], source);
      }
      assert.deepEqual(await tx.$queryRaw`SELECT id FROM "Location" WHERE id='other-location' FOR UPDATE SKIP LOCKED`,
        [{ id: "other-location" }]);
      assert.deepEqual(await tx.$queryRaw`SELECT
        pg_try_advisory_xact_lock(hashtextextended('platform-youtube:estio:clerk',0)) AS selected,
        pg_try_advisory_xact_lock(hashtextextended('platform-youtube:substo:clerk',0)) AS other`,
        [{ selected: false, other: true }]);
    });
    assert.equal(await count(), before + 1);
    assert.equal(await db.buildControl.count(), 0);
    assert.equal(await db.buildJob.count(), 0);
  });
});
