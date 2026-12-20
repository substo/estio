import assert from "node:assert/strict";
import test from "node:test";
import { adminProject, BuildForbidden, getAdminProject, type BuildAdmin } from "./project-access";
import { locationId, member, origin, reviewFixture, team } from "./review-authority.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const enabled = "DEARBUILD_REVIEW_ENABLED", environment = "DEARBUILD_REVIEW_ENVIRONMENT";
const selection = "active_location_id=" + locationId;
const launcher = { path: "/dearbuild", searchParams: {} } as const;
const library = { path: "/studio/library", searchParams: {}, locationId, view: "sources",
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const expected = { account: "clerk", session: "private-session", location: locationId };
type Overrides = Partial<Record<string, string | null>>;
type Query = { action: string; args?: { query?: string } };

test("private initial Review document hints on disposable PostgreSQL", { skip: !bin }, async t => {
  const { sql, db, session, ambient, select, blocked } = await reviewFixture(t, bin!);
  const saved = { ...session, sessionStatus: "active" };
  Object.assign(session, saved);
  const run = (statement: string) => sql("-c", statement);
  const h = ambient();
  function navigation(overrides: Overrides = {}) {
    for (const key of [...h.keys()]) h.delete(key);
    const values = { host: "estio.co", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", "sec-fetch-dest": "document",
      "sec-fetch-user": "?1", referer: origin + "/dearbuild", cookie: selection + "; __session=synthetic", ...overrides };
    for (const [key, value] of Object.entries(values)) if (value != null) h.set(key, value);
  }
  for (const name of [enabled, "SUBSTO_APP_HOSTS"]) {
    const original = process.env[name];
    delete process.env[name];
    t.after(() => { if (original === undefined) delete process.env[name]; else process.env[name] = original; });
  }
  const auth = t.mock.method(require("@clerk/nextjs/server"), "auth");
  const cookies = t.mock.method(require("next/headers"), "cookies");
  // Observe both model and raw queries at the common Prisma 6 dispatch point.
  const handler = (db as unknown as { _requestHandler: { request: (query: Query) => Promise<unknown> } })._requestHandler;
  const dispatch = handler.request.bind(handler);
  const queries = t.mock.method(handler, "request");
  const { getReviewHostHint: hint } = await import("./review-host-gate");
  const neither = async () => {
    assert.equal(await hint(launcher), null);
    assert.equal(await hint(library), null);
  };
  navigation();

  await t.test("both defaults and near misses stop before cookies, Clerk and Prisma", async () => {
    delete process.env[environment];
    await neither();
    process.env[environment] = "production";
    await neither();
    for (const value of ["", "0", "true", "1 "]) {
      process.env[enabled] = value;
      await neither();
    }
    process.env[enabled] = "1";
    delete process.env[environment];
    await neither();
    for (const value of ["", "preview", "Production", " production"]) {
      process.env[environment] = value;
      await neither();
    }
    process.env[environment] = "production";
    assert.equal(cookies.mock.callCount(), 0);
    assert.equal(auth.mock.callCount(), 0);
    assert.equal(queries.mock.callCount(), 0);
  });

  await t.test("ordinary documents, other views, RSC and prefetch do no extra session or database work", async () => {
    for (const referer of [null, origin, origin + "/", origin + "/studio/library", origin + "/dearbuild/",
      origin + "/dearbuild?", origin + "/dearbuild?review=1", origin + "/dearbuild#pin",
      "http://estio.co/dearbuild", "https://substo.com/dearbuild", "https://estio.co:443/dearbuild",
      "https://user@estio.co/dearbuild", origin + "/dearbuild, " + origin + "/dearbuild"]) {
      navigation({ referer });
      assert.equal(await hint(library), null);
    }
    for (const overrides of [{ "sec-fetch-site": "none", referer: null }, { "sec-fetch-user": null }, { "sec-fetch-user": "?0" }]) {
      navigation(overrides);
      assert.equal(await hint(library), null);
    }
    for (const overrides of [
      { "sec-fetch-mode": null }, { "sec-fetch-mode": "cors" }, { "sec-fetch-site": null },
      { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-dest": null },
      { "sec-fetch-dest": "iframe" }, { "sec-fetch-dest": "frame" }, { "sec-fetch-dest": "empty" },
      { rsc: "1" }, { accept: "text/x-component" }, { "next-router-state-tree": "[]" }, { "next-url": "/studio" },
      { "next-router-prefetch": "1" }, { "next-router-segment-prefetch": "/" }, { "x-middleware-prefetch": "1" },
      { purpose: "prefetch" }, { "sec-purpose": "prefetch;prerender" }, { "next-action": "name" },
    ]) {
      navigation(overrides);
      await neither();
    }
    navigation();
    for (const searchParams of [{ q: "" }, { view: "sources" }, { page: "0" }, { unknown: [""] }, { _rsc: "x" }]) {
      assert.equal(await hint({ ...library, searchParams }), null);
      assert.equal(await hint({ ...launcher, searchParams }), null);
    }
    for (const patch of [{ view: "channels" }, { view: "trends" }, { path: "/studio/library/" },
      { path: "/dearbuild/design" }, { access: null }, { access: { ...library.access, app: "substo" } },
      { access: { ...library.access, locationId: "other-location" } }, { searchParams: undefined }]) {
      assert.equal(await hint({ ...library, ...patch } as typeof library), null);
    }
    assert.equal(cookies.mock.callCount(), 0);
    assert.equal(auth.mock.callCount(), 0);
    assert.equal(queries.mock.callCount(), 0);
  });

  await t.test("conflicting transport, identity overrides and collapsed cookies fail before Clerk or Prisma", async () => {
    for (const overrides of [
      { host: null }, { host: "estio.co:443" }, { host: "estio.co." }, { host: "www.estio.co" },
      { host: "tenant.example" }, { host: "substo.com" }, { host: "estio.co, estio.co" },
      { origin: "http://estio.co" }, { origin: origin + "/" }, { origin: "null" }, { origin: origin + ", " + origin },
      { "x-forwarded-host": "alias.example" }, { "x-forwarded-host": null }, { "x-forwarded-host": "estio.co, estio.co" },
      { "x-forwarded-proto": null }, { "x-forwarded-proto": "http" }, { "x-forwarded-proto": "https, https" },
      { "x-forwarded-port": "80" }, { forwarded: "host=estio.co" }, { "x-forwarded-prefix": "/studio" },
      { x_forwarded_host: "alias.example" }, { authorization: "Bearer other" }, { "proxy-authorization": "other" },
      { "x-studio-tenant": locationId }, { "x-build-project": "estio-pilot" }, { "x-estio-session": "other" },
      { "x-dearbuild-review-launch": "x" }, { "x-http-method-override": "GET" }, { "x-middleware-set-cookie": selection },
      { cookie: null }, { cookie: "__session=test" }, { cookie: "active_location_id=other-location" },
      ...[selection, "active_location_id=other-location", "__session=a; __session_b=b", "__session=",
        "__Secure-DearBuild-Review-" + "0".repeat(32) + "=g." + "a".repeat(64), "extra=" + "a".repeat(8192)]
        .map(value => ({ cookie: selection + "; " + value })),
    ]) {
      navigation(overrides);
      await neither();
    }
    navigation();
    process.env.SUBSTO_APP_HOSTS = "estio.co";
    await neither();
    delete process.env.SUBSTO_APP_HOSTS;
    for (const ids of [[], [locationId, locationId], ["other-location"]]) {
      select(...ids);
      await neither();
    }
    select(locationId);
    assert.equal(auth.mock.callCount(), 0);
    assert.equal(queries.mock.callCount(), 0);
  });

  await t.test("signed out, pending, non-session and impersonated requests never query the database", async () => {
    for (const patch of [{ isAuthenticated: false }, { sessionStatus: "pending" }, { tokenType: "api_key" },
      { actor: { sub: "other" } }, { sessionId: null }, { sessionId: " " }, { userId: "" }]) {
      Object.assign(session, saved, patch);
      await neither();
    }
    Object.assign(session, saved);
    assert.equal(await hint({ ...library, access: { ...library.access, userId: "other" } }), null);
    assert.ok(auth.mock.callCount() > 0);
    assert.equal(queries.mock.callCount(), 0);
  });

  await t.test("workspace remains independent, both hints need explicit membership and an exact selection", async () => {
    select();
    navigation({ cookie: "__session=synthetic" });
    const read = await getAdminProject();
    assert.ok(read);
    assert.throws(() => adminProject(read, "write"), BuildForbidden);
    await neither();
    select(locationId);
    navigation();
    await neither();
    run(member);
    for (const id of ["stale", "foreign", "other-location"]) {
      select(id);
      navigation({ cookie: "active_location_id=" + id });
      assert.equal(await hint(library), null);
      if (id === "other-location") assert.deepEqual(await hint(launcher), { ...expected, location: id });
      else assert.equal(await hint(launcher), null);
    }
    select(locationId);
    navigation({ referer: null, "sec-fetch-site": "none" });
    assert.deepEqual(await hint(launcher), expected);
    navigation({ origin, "x-forwarded-port": "443" });
    const before = queries.mock.callCount();
    for (const page of [launcher, library]) {
      const result = await hint(page);
      assert.deepEqual(result, expected);
      assert.ok(Object.isFrozen(result));
      assert.throws(() => adminProject(result as unknown as BuildAdmin, "read"), BuildForbidden);
    }
    const calls = queries.mock.calls.slice(before);
    assert.ok(calls.length);
    for (const { arguments: [query] } of calls) {
      if (query.action === "queryRaw") {
        assert.match(query.args?.query ?? "", /^\s*SELECT\b/i);
        assert.doesNotMatch(query.args!.query!, /BuildReviewTicket|FOR (UPDATE|SHARE)|pg_advisory/i);
      } else assert.match(query.action, /^find(Unique|Many)$/);
    }
    run(team);
    assert.equal(await hint(library), null);
    const rendered = { ...library, access: { ...library.access, role: "MEMBER" as const } };
    assert.deepEqual(await hint(rendered), expected);
    run(`UPDATE "BuildProjectMember" SET role='OWNER'`);
    assert.deepEqual(await hint(rendered), expected);
    run('DELETE FROM "_LocationToUser"');
    await neither();
    run('DELETE FROM "UserLocationRole"');
    navigation();
  });

  await t.test("live operator, membership, origin, edition and Studio profile are independent", async () => {
    for (const [disable, restore] of [
      [`UPDATE "User" SET "platformRole"='STANDARD'`, `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`],
      [`UPDATE "User" SET "authRealm"='substo'`, `UPDATE "User" SET "authRealm"='estio'`],
      [`UPDATE "BuildProjectMember" SET "revokedAt"=now()`, `UPDATE "BuildProjectMember" SET "revokedAt"=NULL`],
      [`UPDATE "BuildOrigin" SET environment='preview'`, `UPDATE "BuildOrigin" SET environment='production'`],
      [`UPDATE "BuildOrigin" SET "editionKey"='substo'`, `UPDATE "BuildOrigin" SET "editionKey"='estio' WHERE origin='https://estio.co'`],
      [`INSERT INTO studio.platform_profile_deletions VALUES ('estio','clerk')`, 'DELETE FROM studio.platform_profile_deletions'],
      ['ALTER TABLE studio.platform_profile_deletions RENAME TO unavailable', 'ALTER TABLE studio.unavailable RENAME TO platform_profile_deletions'],
    ]) {
      run(disable);
      try { await neither(); } finally { run(restore); }
    }
    assert.deepEqual(await hint(library), expected);
  });

  await t.test("replacement between uncached reads cannot inherit eligibility", async () => {
    let replaced = false;
    queries.mock.mockImplementation(async query => {
      const result = await dispatch(query);
      if (!replaced && query.args?.query?.includes('"BuildProjectMember"')) {
        run(`DELETE FROM "BuildProjectMember"; ${member}`);
        replaced = true;
      }
      return result;
    });
    run(`UPDATE "BuildProjectMember" SET role='REVIEWER'`);
    try {
      assert.equal(await hint(library), null);
      assert.ok(replaced);
    } finally { queries.mock.mockImplementation(dispatch); }
    assert.deepEqual(await hint(library), expected);
  });

  await t.test("changes during a blocked lookup suppress the hint", async () => {
    for (const change of [
      () => { session.sessionId = "replacement"; }, () => { session.actor = {}; },
      () => { select("other-location"); }, () => h.set("host", "substo.com"),
      () => { process.env[enabled] = "0"; },
    ]) {
      assert.equal(await blocked('LOCK TABLE "BuildProjectMember" IN ACCESS EXCLUSIVE MODE',
        () => hint(library), async () => { change(); }), null);
      Object.assign(session, saved);
      select(locationId);
      process.env[enabled] = "1";
      navigation();
    }
    assert.equal(await blocked('LOCK TABLE "BuildProjectMember" IN ACCESS EXCLUSIVE MODE',
      () => hint(launcher), async tx => {
        await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
      }), null);
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    assert.deepEqual(await hint(library), expected);
    assert.equal(await db.buildReviewTicket.count(), 0);
    assert.equal(await db.buildControl.count(), 0);
    assert.equal(await db.buildJob.count(), 0);
    assert.equal(await db.location.count(), 3);
  });
});
