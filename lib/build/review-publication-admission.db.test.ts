import assert from "node:assert/strict";
import { createHash, createSecretKey, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient, type Prisma } from "@prisma/client";
import { cookiePrefix, launchHeader } from "../auth/dearbuild-review-http";
import { BuildForbidden } from "./project-access";
import type { Publication } from "./release-publication";
import { locationId, member, origin, reviewFixture } from "./review-authority.test.fixture";
import type { LaunchDependencies, ReservedNoteEvidence } from "./review-launch-evidence";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const blue: Publication = { slot: "blue", revision: "a".repeat(40), buildId: "build_1",
  fingerprint: "b".repeat(64), at: "2026-12-20T13:00:00.123456+00:00" };
const later = { ...blue, at: "2026-12-20T13:00:00.123457+00:00" };
const green: Publication = { ...blue, slot: "green", at: "2026-12-20T13:00:01+00:00" };
const evidence = (p = blue) => ({ published: p, marker: p.revision, activePort: p.slot === "blue" ? 3001 : 3002, uncached: p });
const grants = `GRANT USAGE ON SCHEMA review_admission TO estio_review_app, estio_review_operator;
  GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO estio_review_app;
  GRANT EXECUTE ON FUNCTION review_admission.close_gate(), review_admission.open_gate(uuid,text) TO estio_review_operator`;

test("private publication admission and reserved saves", { skip: !bin }, async t => {
  const { db, sql, url, request, authority, blocked, dir, pg, socket } = await reviewFixture(t, bin!, "admission");
  sql("-c", "GRANT SELECT (realm, subject, state) ON access_request TO estio_review_app");
  const { readReviewPublication } = await import("./review-publication-admission");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  const client = (name: string, database = "postgres") => {
    const connection = new PrismaClient({ datasourceUrl: url.replace("estio_review_app@", name + "@")
      .replace("/postgres?", "/" + database + "?") });
    t.after(() => connection.$disconnect());
    return connection;
  };
  const operator = client("estio_review_operator"), other = client("serving");
  const close = async (tx: Prisma.TransactionClient = operator) =>
    (await tx.$queryRaw<{ token: string }[]>`SELECT review_admission.close_gate()::text AS token`)[0].token;
  const open = (token: string, input = JSON.stringify(evidence()), tx: Prisma.TransactionClient = operator) =>
    tx.$executeRaw`SELECT review_admission.open_gate(${token}::uuid, ${input})`;
  const read = (tx?: Prisma.TransactionClient) => readReviewPublication(async () => blue, tx);
  const generation = async () => {
    const sample = await read();
    assert.ok(sample);
    assert.deepEqual(sample.serving, blue);
    return sample.generation;
  };

  await t.test("default rights stripped, dedicated login and exact ACL required", async () => {
    assert.equal(run(`SELECT NOT has_table_privilege('estio_review_app','review_admission.gate','INSERT,UPDATE,DELETE,TRUNCATE')
      AND NOT has_function_privilege('serving','review_admission.close_gate()','EXECUTE')`), "t");
    await assert.rejects(close());
    assert.equal(await read(), null);
    run(grants);
    assert.equal(await read(), null);
    for (const statement of ["UPDATE review_admission.gate SET challenge = NULL", "DELETE FROM review_admission.gate",
      "TRUNCATE review_admission.gate", "INSERT INTO review_admission.gate DEFAULT VALUES",
      "SELECT * FROM review_admission.gate FOR UPDATE", "SELECT review_admission.close_gate()"]) {
      await assert.rejects(db.$executeRawUnsafe(statement), /permission denied/);
    }
    await assert.rejects(close(db));
    await assert.rejects(open(randomUUID(), undefined, db), /permission denied/);
    await assert.rejects(operator.$transaction(tx => close(tx), { isolationLevel: "RepeatableRead" }));
    run("GRANT estio_review_operator TO serving");
    await assert.rejects(close());
    await assert.rejects(other.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL ROLE estio_review_operator`;
      await close(tx);
    }));
    run("REVOKE estio_review_operator FROM serving; GRANT EXECUTE ON FUNCTION review_admission.close_gate() TO PUBLIC");
    await assert.rejects(close());
    run("REVOKE EXECUTE ON FUNCTION review_admission.close_gate() FROM PUBLIC");
  });

  await t.test("committed close, one-use challenge and complete matching operator observations", async () => {
    await assert.rejects(open(randomUUID()));
    await assert.rejects(operator.$transaction(async tx => open(await close(tx), undefined, tx)), /Close required/);
    const stale = await close(), ticket = await close();
    await assert.rejects(open(stale));
    for (const patch of [{ published: null }, { marker: null }, { activePort: 3002 }, { uncached: later },
      { published: undefined }, { uncached: undefined }, { marker: undefined }, { generation: "f".repeat(32) }]) {
      await assert.rejects(open(ticket, JSON.stringify({ ...evidence(), ...patch })));
    }
    for (const patch of [{ at: "2026-02-29T00:00:00+00:00" }, { at: "2026-12-20T13:00:00.123+00:00" },
      { revision: "" }, { buildId: "../" }, { fingerprint: "" }, { unexpected: true }]) {
      await assert.rejects(open(ticket, JSON.stringify(evidence({ ...blue, ...patch }))));
    }
    await assert.rejects(open(ticket, JSON.stringify(evidence()).replace('{"published"', '{"marker":"duplicate","published"')));
    assert.equal(await read(), null);
    await open(ticket);
    await assert.rejects(open(ticket));
    const first = await generation();
    assert.equal(await db.$transaction(async tx => (await read(tx))?.generation), first);
    for (const sample of [null, later, green, { ...blue, buildId: "different" }, { ...blue, revision: "c".repeat(40) },
      { ...blue, fingerprint: "d".repeat(64) }]) assert.equal(await readReviewPublication(async () => sample), null);
    assert.equal(await readReviewPublication(async () => { throw new Error("unavailable"); }), null);
    assert.equal(await read(db), null);
    run("GRANT UPDATE (serving) ON review_admission.gate TO serving");
    assert.equal(await read(), null);
    run("REVOKE UPDATE (serving) ON review_admission.gate FROM serving");
    run("GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO PUBLIC");
    assert.equal(await read(), null);
    run("REVOKE EXECUTE ON FUNCTION review_admission.sample(boolean) FROM PUBLIC");
    await assert.rejects(operator.$transaction(async tx => {
      await open(await close(), undefined, tx);
      throw new Error("interrupted");
    }), /interrupted/);
    assert.equal(await read(), null);
    await open(await close());
    assert.notEqual(await generation(), first);
  });

  const { handleReviewPost } = await import("./review-post");
  const { launchProof, captureCorrelation } = await import("./review-document-evidence");
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  process.env[enabled] = "1";
  run(`${member}; GRANT USAGE ON SCHEMA studio TO estio_review_app;
    GRANT SELECT ON studio.platform_profile_deletions, "Location", "UserLocationRole", "_LocationToUser" TO estio_review_app;
    GRANT UPDATE ON "Location" TO estio_review_app`);
  const page = { path: "/studio/library", searchParams: {}, view: "sources", locationId,
    access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
  const target = { origin, routeTemplate: page.path, view: "saved-sources" } as const;
  const selection = "active_location_id=" + locationId;
  const post = (action: string, extra: Record<string, string>, body?: string) =>
    request({ body, headers: { "sec-fetch-mode": "same-origin", "sec-fetch-site": "same-origin",
      "sec-fetch-dest": "empty", cookie: selection, "x-dearbuild-review-action": action,
      referer: origin + (["issue", "begin"].includes(action) ? "/dearbuild" : page.path), ...extra } });
  const key = createSecretKey(randomBytes(32));
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const proofHeader = "x-dearbuild-review-proof";
  async function launch() {
    const seed = randomBytes(32).toString("hex"), commitment = hash("library-v1:" + seed);
    const deps = (action: "begin" | "render" | "collect" | "exchange"): LaunchDependencies => ({
      key, read: async (_, tx) => {
        const sample = await read(tx);
        if (!sample) return null;
        const common = { ...target, ...sample, method: "POST" } as const;
        return action === "render" ? { ...common, action, originalTarget: page.path, initialDocument: true,
          rendered: blue, form: "reserved=" + commitment + "\r\n" }
          : { ...common, action, originalTarget: "/api/build/review" };
      },
    });
    const text = { "content-type": "text/plain;charset=UTF-8" };
    await authority.beginLibraryReviewLaunch(post("begin", { ...text, "content-length": "75" },
      "library-v1:" + commitment), deps("begin"));
    request({ headers: { "x-studio-tenant": null, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", "sec-fetch-dest": "document",
      referer: origin + "/dearbuild", cookie: selection, "content-type": "text/plain", "content-length": "75" },
      body: "reserved=" + commitment + "\r\n" });
    const id = await authority.renderLibraryReviewLaunch(page, deps("render"));
    assert.ok(id);
    const reference = (await authority.collectLibraryReviewLaunch(post("collect", { ...text, "content-length": "97" },
      id + ":" + seed), deps("collect"))).take();
    const proof = randomBytes(32).toString("hex");
    const grant = await handleReviewPost(post("issue", {
      [proofHeader]: hash("dearbuild.review.document.v1:" + reference + ":" + proof),
    }), { mode: "reserved", ...deps("exchange") });
    assert.equal(grant.status, 204);
    const selector = grant.headers.get(launchHeader)!;
    const headers = { [launchHeader]: selector, [proofHeader]: proof };
    const exchange = post("exchange", { ...headers, "x-dearbuild-review-document": reference,
      cookie: selection + "; " + grant.headers.get("set-cookie")!.split(";")[0] });
    const session = (await authority.exchangeReservedLibraryReviewDocument(exchange, reference, deps("exchange").read)).take();
    const cookie = selection + "; " + cookiePrefix + selector + "=s." + session;
    const prepared = JSON.stringify({ eventId: randomUUID(), comment: "Independent draft",
      selection: { kind: "page", routeTemplate: page.path, viewportClass: "wide" } });
    const capture = { ...target, generation: await generation(), captured: blue,
      sessionBinding: captureCorrelation(session, launchProof(selector, proof)), requestFingerprint: hash(prepared) };
    const readers: ReservedNoteEvidence = {
      async readAdmission(_, tx) {
        const sample = await read(tx);
        return sample && { ...target, ...sample, action: "note", method: "POST", originalTarget: "/api/build/review" };
      },
      readCapture: async () => capture,
    };
    return { capture, readers, save: (overrides: Partial<ReservedNoteEvidence> = {}, bytes = prepared) =>
      authority.submitReservedLibraryReviewNote(post("note", { ...headers, cookie }, bytes), { ...readers, ...overrides }) };
  }

  async function waiting(role: string) {
    for (let i = 0; i < 200; i++) {
      if (run(`SELECT EXISTS (SELECT FROM pg_stat_activity WHERE usename = '${role}'
        AND cardinality(pg_blocking_pids(pid)) > 0)`) === "t") return;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail("Expected a PostgreSQL lock wait");
  }

  await t.test("readers coexist and a waiting close rechecks the operator grant", async () => {
    const original = await generation();
    let denied!: Promise<void>;
    await db.$transaction(async tx => {
      assert.equal((await read(tx))?.generation, original);
      await db.$transaction(async other => {
        await other.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
        assert.equal((await read(other))?.generation, original);
      });
      denied = assert.rejects(close(), /Admission unavailable/);
      await waiting("estio_review_operator");
      run("REVOKE EXECUTE ON FUNCTION review_admission.close_gate() FROM estio_review_operator");
    });
    await denied;
    assert.equal(await generation(), original);
    run(grants);
  });

  await t.test("close waits through deferred save commit, then denies delivery and same-artifact rollback", async () => {
    const tab = await launch();
    await assert.rejects(tab.save({ readCapture: async () => null }), BuildForbidden);
    await assert.rejects(tab.save({ readAdmission: async () => null }), BuildForbidden);
    await assert.rejects(tab.save({}, "{}"), BuildForbidden);
    run(`CREATE FUNCTION hold_note() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9016); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_note AFTER INSERT ON "BuildReviewNote" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION hold_note()`);
    let closing: Promise<string> | undefined;
    await assert.rejects(blocked("SELECT pg_advisory_xact_lock(9016)", () => tab.save({
      async readAdmission(scope, tx) {
        if (!tx && closing) await closing;
        return tab.readers.readAdmission(scope, tx);
      },
    }), async () => {
      closing = close();
      await waiting("estio_review_operator");
      assert.equal(await db.buildReviewNote.count(), 0);
    }), BuildForbidden);
    assert.ok(closing);
    const ticket = await closing;
    assert.equal(await db.buildReviewNote.count(), 1);
    assert.equal(await read(), null);
    await open(ticket, JSON.stringify(evidence(green)));
    assert.equal(await read(), null);
    assert.deepEqual((await readReviewPublication(async () => green))?.serving, green);
    await open(await close());
    const fresh = await generation();
    assert.notEqual(fresh, tab.capture.generation);
    await assert.rejects(tab.save(), BuildForbidden);
    await assert.rejects(tab.save({ readCapture: async () => ({ ...tab.capture, generation: fresh }) }), BuildForbidden);
    const next = await launch();
    assert.deepEqual(await next.save(), await next.save());
    assert.equal(await db.buildReviewNote.count(), 2);
  });

  await t.test("exclusive close wins before the first transactional sample", async () => {
    const tab = await launch();
    let pending!: Promise<void>;
    const ticket = await operator.$transaction(async tx => {
      const token = await close(tx);
      pending = assert.rejects(tab.save(), BuildForbidden);
      await waiting("estio_review_app");
      return token;
    });
    await pending;
    await open(ticket);
    await assert.rejects(tab.save({ readCapture: async () => ({ ...tab.capture, generation: await generation() }) }), BuildForbidden);
    assert.equal(await db.buildReviewNote.count(), 2);
  });

  await t.test("ACL-free filtered restore omits the gate, full and in-place restores cannot replay it", async () => {
    const tab = await launch();
    const dump = dir + "/open.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    pg("createdb", ...socket, "-O", "fixture_owner", "restored");
    const restore = (...args: string[]) => pg("psql", "-XqAt", ...socket, "-d", "restored", "-v", "ON_ERROR_STOP=1",
      ...args).toString().trim();
    restore("-c", "CREATE SCHEMA studio AUTHORIZATION fixture_owner");
    pg("pg_restore", ...socket, "--single-transaction", "--exit-on-error", "--no-owner", "--no-acl",
      "--schema=public", "--schema=studio", "--role=fixture_owner", "-d", "restored", dump);
    assert.equal(restore("-c", `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO estio_review_app;
      ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner IN SCHEMA public GRANT ALL ON TABLES TO estio_review_app;
      SELECT to_regnamespace('review_admission') IS NULL AND EXISTS (SELECT FROM "BuildReviewTicket")`), "t");
    const restored = client("estio_review_app", "restored");
    await assert.rejects(restored.$queryRaw`SELECT review_admission.sample(true)`);
    restore("-c", "SET ROLE fixture_owner", "-f", "prisma/migrations/20261220050000_dearbuild_publication_admission/migration.sql");
    assert.equal(restore("-c", `${grants};
      SELECT NOT has_table_privilege('estio_review_app','review_admission.gate','INSERT,UPDATE,DELETE,TRUNCATE')`), "t");
    const closed = [{ sample: null }];
    assert.deepEqual(await restored.$queryRaw`SELECT review_admission.sample(true)`, closed);
    assert.equal(await restored.buildReviewNote.count(), 2);

    pg("createdb", ...socket, "full_copy");
    pg("pg_restore", ...socket, "-e", "-d", "full_copy", dump);
    assert.deepEqual(await client("estio_review_app", "full_copy").$queryRaw`SELECT review_admission.sample(true)`, closed);
    await close();
    run("TRUNCATE review_admission.gate");
    pg("pg_restore", ...socket, "-e", "-a", "-n", "review_admission", "-d", "postgres", dump);
    assert.equal(await read(), null);
    await open(await close());
    await assert.rejects(tab.save({ readCapture: async () => ({ ...tab.capture, generation: await generation() }) }), BuildForbidden);
    assert.equal(await db.buildReviewNote.count(), 2);
  });

  await t.test("restart invalidates the opening before any new operator action", async () => {
    const original = await generation();
    await Promise.all([db.$disconnect(), operator.$disconnect()]);
    pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-m", "fast", "-w", "restart");
    assert.equal(await read(), null);
    await open(await close());
    assert.notEqual(await generation(), original);
  });
});
