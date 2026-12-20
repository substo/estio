import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { publicationOwnerRequest, type OwnerMemoryRequest } from "./product-memory-api";
import { publicationSummaryFor } from "./publication-summary-api";
import { publicationHistory } from "./publication-summary-journey.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const url = "https://estio.co/api/build/product-memory";
const headers = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin", "x-forwarded-host": "estio.co",
  "x-forwarded-proto": "https", "x-forwarded-port": "443", "x-studio-tenant": null, cookie: "__session=private-cookie" };
const input = { action: "publication-summary", edition: "estio" } satisfies OwnerMemoryRequest;
const body = JSON.stringify(input);
const errors = { 400: "Invalid product memory request", 403: "Forbidden", 404: "Product memory disabled",
  503: "Product memory unavailable" };
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", lookup = "DEARBUILD_OWNER_LOOKUP_ONLY";
const earlier = "DEARBUILD_PUBLICATION_EARLIER_ID", later = "DEARBUILD_PUBLICATION_LATER_ID";
const key = "DEARBUILD_PUBLICATION_KEY", keyId = "DEARBUILD_PUBLICATION_KEY_ID";
const owner = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`;
const lock = 'SELECT id FROM "BuildRepository" FOR UPDATE';

test("Product memory reads only the server-selected history for the original pilot owner", { skip: !bin }, async t => {
  const unrelated = ["BUILD_WORKER_HTTP_SECRET", "BUILD_WORKER_SECRET", "BUILD_EXTERNAL_SECRET", "DEARBUILD_ASSOCIATION_REVIEW_KEY"];
  for (const name of [memory, lookup, earlier, later, key, keyId, ...unrelated]) {
    const saved = process.env[name];
    delete process.env[name];
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  const { session, request, ambient, run, blocked, state, checkPublic, history, times } = await publicationHistory(t, bin!);
  const { POST } = await import("../../app/api/build/product-memory/route");
  const original = { ...session };
  const { pairs } = history;
  const setup = { [earlier]: pairs.original[0], [later]: pairs.original[1], [key]: history.key, [keyId]: history.keyId };
  const before = state();
  const make = (data: BodyInit = body, patch: Record<string, string | null> = {}, target = url) =>
    request({ url: target, body: data, headers: { ...headers, ...patch } });
  async function send(req = make(), status: 200 | keyof typeof errors = 200) {
    const response = await POST(req);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    checkPublic(JSON.stringify([...response.headers]));
    const text = await response.text();
    checkPublic(text);
    const value: unknown = JSON.parse(text);
    if (status !== 200) assert.deepEqual(value, { error: errors[status] });
    return value;
  }
  const denied = (req = make()) => send(req, 403);
  const read = async () => publicationSummaryFor("estio").parse(await send());
  const duringBody = (change: () => void) => make(new ReadableStream({
    pull(controller) {
      change();
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  }, { highWaterMark: 0 }));

  await t.test("disabled memory and incomplete or reused setup reveal nothing", async () => {
    const disabled = make();
    await send(disabled, 404);
    assert.equal(disabled.bodyUsed, false);
    process.env[memory] = "1";
    run(owner);
    await send(make(), 503);
    for (const name of Object.keys(setup)) {
      Object.assign(process.env, setup);
      delete process.env[name];
      await send(make(), 503);
    }
    for (const patch of [{ [earlier]: "latest" }, { [later]: setup[earlier] }, { [keyId]: "bad key" }, { [key]: "short" }]) {
      Object.assign(process.env, setup, patch);
      await send(make(), 503);
    }
    Object.assign(process.env, setup);
    for (const name of unrelated) {
      process.env[name] = history.key;
      await send(make(), 503);
      delete process.env[name];
    }
  });

  await t.test("the original pair survives rollback and stays separate by edition", async () => {
    const result = await read();
    assert.ok(result.status === "possible-impact");
    assert.deepEqual([result.earlier.observedAt, result.later.observedAt], times.slice(0, 2));
    assert.deepEqual(result.features.map(r => [r.earlier?.name, r.earlier?.revision, r.later?.name, r.later?.revision]),
      [["Add source", 1, "Import video", 2]]);
    const substo = publicationSummaryFor("substo").parse(await send(make(JSON.stringify({ ...input, edition: "substo" }))));
    assert.ok(substo.status === "possible-impact");
    assert.deepEqual(substo.features.map(r => [r.earlier?.name, r.later?.name]), [["Browse library", "Browse library"]]);
    Object.assign(process.env, { [earlier]: pairs.rollback[0], [later]: pairs.rollback[1] });
    assert.equal((await read()).status, "incomplete");
    Object.assign(process.env, setup);
    assert.deepEqual(await read(), result);
  });

  await t.test("strict input, origin, proxy and ambient headers", async () => {
    for (const patch of [{ edition: "both" }, { edition: null }, { path: "lib/private-file.ts" }, { key: history.key },
      { keyId: history.keyId }, { token: "private-token" }, { earlier: setup[earlier] }, { later: setup[later] },
      { handle: {} }, { projectId: "estio-pilot" }, { actor: "private-admin" }, { sessionId: session.sessionId }]) {
      const bad = { ...input, ...patch };
      assert.equal(publicationOwnerRequest.safeParse(bad).success, false);
      await send(make(JSON.stringify(bad)), 400);
    }
    await send(make('{"action":"publication-summary","edition":"substo","edition":"estio"}'), 400);
    await send(make(body, {}, url + "?earlier=private-id"), 400);
    for (const patch of [{ origin: "https://substo.com" }, { host: "substo.com" }, { host: "tenant.example" },
      { "x-forwarded-host": "substo.com" }, { "x-forwarded-proto": "http" }, { "x-forwarded-port": "3001" },
      { "sec-fetch-site": "same-site" }, { authorization: "Bearer private-token" }, { "x-observation-id": setup[earlier] },
      { "x-earlier-id": setup[earlier] }, { "x-api-key": history.key }, { "x-dearbuild-publication-key": history.key }
    ] as Record<string, string>[]) await denied(make(body, patch));
    await denied(make(body, {}, url.replace("estio.co", "substo.com")));
    for (const [name, value] of [["cookie", "__session=private-changed"], ["host", "www.estio.co"]]) {
      const req = make();
      ambient().set(name, value);
      await denied(req);
    }
  });

  await t.test("missing, reversed, unverified and inaccessible history give no observations", async () => {
    const expected = { edition: input.edition, status: "missing-comparison", deployment: "unknown", behavior: "unknown",
      linksAtPublication: "unknown", ownerIntent: "unassessed" };
    for (const patch of [{ [earlier]: pairs.missing[0] }, { [earlier]: setup[later], [later]: setup[earlier] },
      { [keyId]: "wrong-id" }, { [key]: randomBytes(32).toString("hex") }]) {
      Object.assign(process.env, setup, patch);
      assert.deepEqual(await read(), expected);
    }
    Object.assign(process.env, setup);
    run("REVOKE SELECT ON publication_history.observation FROM estio_review_app");
    assert.deepEqual(await read(), expected);
    run("GRANT SELECT ON publication_history.observation TO estio_review_app");
    assert.equal((await read()).status, "possible-impact");
  });

  await t.test("administrator, session and membership are all required, including before the body", async () => {
    for (const patch of [{ actor: {} }, { tokenType: "api_key" }, { isAuthenticated: false }, { sessionStatus: "pending" },
      { sessionId: "" }, { userId: "unknown" }]) {
      Object.assign(session, patch);
      await denied();
      Object.assign(session, original);
    }
    run(`UPDATE "User" SET "platformRole" = 'STANDARD'`);
    await denied();
    run(`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'; UPDATE "BuildProjectMember" SET role = 'REVIEWER'`);
    await denied();
    run(`UPDATE "BuildProjectMember" SET role = 'OWNER', "revokedAt" = now()`);
    await denied();
    run('DELETE FROM "BuildProjectMember"');
    await denied();
    await denied(duringBody(() => run(owner)));
    assert.equal((await read()).status, "possible-impact");
  });

  await t.test("no authority lock spans the body, even a restored role or replaced membership vetoes the read", async () => {
    for (const sql of [`DELETE FROM "BuildProjectMember"; ${owner}`,
      'UPDATE "BuildProjectMember" SET "revokedAt" = now(); UPDATE "BuildProjectMember" SET "revokedAt" = NULL',
      `UPDATE "User" SET "platformRole" = 'STANDARD'; UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`]) {
      await denied(duringBody(() => run("SET lock_timeout = '1s'; " + sql)));
    }
    await denied(duringBody(() => { session.sessionId = "private-replacement"; }));
    Object.assign(session, original);
    await send(duringBody(() => { process.env[later] = pairs.rollback[1]; }), 503);
    Object.assign(process.env, setup);
    assert.equal((await read()).status, "possible-impact");
  });

  await t.test("a final independent check vetoes both a usable and a missing comparison", async () => {
    for (const id of [setup[earlier], pairs.missing[0]]) {
      process.env[earlier] = id;
      await blocked(lock, () => denied(), async tx => {
        await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt" = now()`;
      });
      run('UPDATE "BuildProjectMember" SET "revokedAt" = NULL');
      await blocked(lock, () => denied(), async () => {
        run(`SET lock_timeout = '1s'; DELETE FROM "BuildProjectMember"; ${owner}`);
      });
      await blocked(lock, () => denied(), async () => { session.sessionId = "private-replacement"; });
      Object.assign(session, original);
      await blocked(lock, () => denied(), async tx => {
        await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`;
      });
      run(`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`);
    }
    Object.assign(process.env, setup);
    await blocked(lock, () => send(make(), 503), async () => { delete process.env[key]; });
    Object.assign(process.env, setup);
    assert.equal((await read()).status, "possible-impact");
  });

  await t.test("lookup and closed modes refuse comparison, normal history still works", async () => {
    for (const mode of ["1", "invalid"]) {
      process.env[lookup] = mode;
      await denied();
    }
    delete process.env[lookup];
    assert.deepEqual(await send(make('{"action":"recent-review-notes"}')), { items: [], partial: false });
    assert.equal((await read()).status, "possible-impact");
  });
  assert.equal(state(), before);

  await t.test("a substituted seal with the immutable guard restored cannot produce a comparison", async () => {
    // Simulate damaged storage outside the handler, in this disposable database only.
    run(`ALTER TABLE publication_history.observation DISABLE TRIGGER immutable;
      UPDATE publication_history.observation SET seal = repeat('0',64) WHERE observation_id = '${setup[earlier]}';
      ALTER TABLE publication_history.observation ENABLE TRIGGER immutable`);
    const damaged = state();
    assert.notEqual(damaged, before);
    assert.equal((await read()).status, "missing-comparison");
    assert.equal(state(), damaged);
  });
});
