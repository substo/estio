import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import test from "node:test";
import { ownerLookup } from "./owner-lookup-api";
import { publicationSummaryFor } from "./publication-summary-api";
import { publicationHistory } from "./publication-summary-journey.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const url = "https://estio.co/api/build";
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", lookup = "DEARBUILD_OWNER_LOOKUP_ONLY";
const earlier = "DEARBUILD_PUBLICATION_EARLIER_ID", later = "DEARBUILD_PUBLICATION_LATER_ID";
const key = "DEARBUILD_PUBLICATION_KEY", keyId = "DEARBUILD_PUBLICATION_KEY_ID";
const headers = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin", "x-forwarded-host": "estio.co",
  "x-forwarded-proto": "https", "x-studio-tenant": null, cookie: "__session=private-cookie" };
const member = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`;

test("Workspace advertises only an optional comparison for its original owner", { skip: !bin }, async t => {
  for (const name of [memory, lookup, earlier, later, key, keyId, "BUILD_EXTERNAL_SECRET"]) {
    const saved = process.env[name];
    delete process.env[name];
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  const { run, session, ambient, request, blocked, state, history, checkPublic } = await publicationHistory(t, bin!);
  const { GET } = await import("../../app/api/build/route");
  const { POST } = await import("../../app/api/build/product-memory/route");
  const setup = { [earlier]: history.pairs.original[0], [later]: history.pairs.original[1],
    [key]: history.key, [keyId]: history.keyId };
  // Restore normal Workspace reads after the history fixture closed the current map.
  run('GRANT SELECT ON "BuildNode", "BuildEdge", "BuildControl" TO estio_review_app');
  const before = state();
  const get = (patch: Record<string, string | null> = {}, target = url) =>
    request({ url: target, method: "GET", headers: { ...headers, origin: null, "content-type": null, ...patch }, body: null });
  async function read(req = get(), status = 200) {
    const response = await GET(req);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const text = await response.text();
    const wire = JSON.stringify([...response.headers]) + text;
    assert.ok(!Object.values(setup).some(value => wire.includes(value)), "Private comparison input disclosed");
    return JSON.parse(text);
  }
  async function post(status: number) {
    const response = await POST(request({ url: url + "/product-memory", headers: { ...headers, "x-forwarded-port": "443" },
      body: JSON.stringify({ action: "publication-summary", edition: "estio" }) }));
    assert.equal(response.status, status);
    const text = await response.text();
    checkPublic(text);
    if (status === 200) assert.equal(publicationSummaryFor("estio").parse(JSON.parse(text)).status, "possible-impact");
  }
  const baseline = await read();
  assert.ok(Array.isArray(baseline.nodes) && Array.isArray(baseline.talks) && !("publicationComparison" in baseline));
  const workspace = async (available: boolean, req = get()) => {
    const expected = available ? { ...baseline, publicationComparison: true } : baseline;
    assert.ok(isDeepStrictEqual(await read(req), expected), "Unexpected Workspace fields");
  };

  await t.test("no extra owner query without enabled memory and a valid explicit pair", async t => {
    const { default: db } = await import("../db");
    const raw = db.$queryRaw, transaction = db.$transaction;
    let calls = 0, transactions = 0;
    db.$queryRaw = new Proxy(raw, { apply(method, receiver, args) {
      calls++;
      return Reflect.apply(method, receiver, args);
    } });
    db.$transaction = new Proxy(transaction, { apply(method, receiver, args) {
      transactions++;
      return Reflect.apply(method, receiver, args);
    } });
    t.after(() => { db.$queryRaw = raw; db.$transaction = transaction; });
    run(member);
    Object.assign(process.env, setup);
    await workspace(false);
    await post(404);
    process.env[memory] = "1";
    for (const name of Object.keys(setup)) {
      Object.assign(process.env, setup);
      delete process.env[name];
      await workspace(false);
    }
    for (const patch of [{ [earlier]: "latest" }, { [later]: setup[earlier] }, { [keyId]: "bad key" },
      { [key]: "short" }, { BUILD_EXTERNAL_SECRET: setup[key] }]) {
      Object.assign(process.env, setup, patch);
      await workspace(false);
      await post(503);
    }
    delete process.env.BUILD_EXTERNAL_SECRET;
    assert.equal(calls, 0);
    await workspace(true);
    assert.equal(calls, 2);
    assert.equal(transactions, 0, "GET opened a history transaction");
  });

  await t.test("GET accepts the listener port and no Origin, and never needs private history", async () => {
    await post(200);
    run("REVOKE SELECT ON publication_history.observation FROM estio_review_app");
    await workspace(true, get({ "x-forwarded-port": "3001" }, "https://localhost:3001/api/build"));
    await workspace(true, get({ origin: "https://estio.co", "x-forwarded-port": "443" }));
    run("GRANT SELECT ON publication_history.observation TO estio_review_app");
    const invalid: Record<string, string>[] = [{ origin: "https://substo.com" }, { "x-forwarded-host": "substo.com" },
      { "x-forwarded-proto": "http" }, { "x-forwarded-port": "3002" }, { "sec-fetch-site": "cross-site" },
      { authorization: "Bearer invalid" }, { "x-observation-id": setup[earlier] }];
    for (const patch of invalid) await workspace(false, get(patch));
    await workspace(false, get({}, "https://substo.com/api/build"));
    const mismatch = get();
    ambient().set("cookie", "__session=replacement");
    await workspace(false, mismatch);
    for (const query of ["?doc=missing", "?job=missing&file=missing", "?talk=missing"])
      assert.deepEqual(Object.keys(await read(get({}, url + query), 409)), ["error"]);
  });

  await t.test("GET does not grant POST access, and optional failures preserve administrator reads", async () => {
    await workspace(true);
    run('UPDATE "BuildProjectMember" SET "revokedAt" = now()');
    await post(403);
    await workspace(false);
    run('DELETE FROM "BuildProjectMember"');
    await workspace(false);
    await post(403);
    run(member);
    run('REVOKE SELECT ON "BuildProjectMember" FROM estio_review_app');
    await workspace(false);
    run('GRANT SELECT ON "BuildProjectMember" TO estio_review_app');
    session.sessionStatus = "pending";
    await workspace(false);
    await post(403);
    session.sessionStatus = "active";
    session.actor = {};
    assert.deepEqual(await read(get(), 403), { error: "Forbidden" });
    session.actor = null;
    await workspace(true);
    await post(200);
  });

  await t.test("a change during the snapshot withholds only the signal", async () => {
    // Let the test transaction block a real Workspace query.
    run('GRANT UPDATE ON "BuildNode" TO estio_review_app');
    const lock = 'LOCK TABLE "BuildNode" IN ACCESS EXCLUSIVE MODE';
    const original = session.sessionId;
    await blocked('LOCK TABLE "User" IN ACCESS EXCLUSIVE MODE', () => workspace(false), async () => {
      session.sessionId = "changed-before-issue";
    });
    session.sessionId = original;
    await blocked(lock, () => workspace(false), async () => { session.sessionId = "replacement"; });
    session.sessionId = original;
    await blocked(lock, () => workspace(false), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt" = now()`;
    });
    run('UPDATE "BuildProjectMember" SET "revokedAt" = NULL');
    await blocked(lock, () => workspace(false), async () => { run('DELETE FROM "BuildProjectMember"; ' + member); });
    await blocked(lock, () => workspace(false), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`;
      await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`;
    });
    await blocked(lock, () => workspace(false), async () => { process.env[later] = history.pairs.rollback[1]; });
    Object.assign(process.env, setup);
    run('REVOKE UPDATE ON "BuildNode" FROM estio_review_app');
    await workspace(true);
  });

  await t.test("conflicting switches preserve the lookup and closed contracts", async () => {
    process.env[lookup] = "1";
    assert.equal(ownerLookup.parse(await read()).publicationComparison,undefined);
    await post(403);
    try {
      delete process.env[memory];
      process.env.DEARBUILD_OWNER_COMPARISON_ENABLED = "1";
      assert.equal(ownerLookup.parse(await read()).publicationComparison,true);
      await post(200);
      await read(get({"x-project":"other"}),400);
      assert.equal(ownerLookup.parse(await read(get({"x-earlier-id":"other"}))).publicationComparison,undefined);
    } finally {
      delete process.env.DEARBUILD_OWNER_COMPARISON_ENABLED;
      process.env[memory] = "1";
    }
    await post(403);
    process.env[lookup] = "invalid";
    assert.deepEqual(await read(get(), 403), { error: "Forbidden" });
    await post(403);
    delete process.env[lookup];
    await workspace(true);
  });
  assert.equal(state(), before);
});
