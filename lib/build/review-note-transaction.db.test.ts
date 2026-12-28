import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { BuildForbidden, adminProject } from "./project-access";
import { endpoint, locationId, member, origin, reviewFixture, team } from "./review-authority.test.fixture";
import type { VerifyLibraryCapture } from "./review-note-capture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot";
const proof = () => randomBytes(32).toString("hex");
const release = { revision: "a".repeat(40), buildId: "fixture_v1", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
const evidence = { routeTemplate: "/studio/library", view: "saved-sources", serving: release, captured: release } as const;
const verify: VerifyLibraryCapture = async () => evidence;
const original = { eventId: randomUUID(), comment: " Keep Cafe\u0301, Café 📝\r\n ", goal: "\t保留我的笔记",
  selection: { kind: "element", placement: { key: "studio.library.add-source", version: 1,
    routeTemplate: "/studio/library", viewportClass: "wide", position: { x: 0.2504, y: 0.5 } } } };
const body = JSON.stringify(original);
const fresh = () => body.replace(original.eventId, randomUUID());
const deny = (attempt: Promise<unknown>) => assert.rejects(attempt, (e: unknown) => {
  assert.ok(e instanceof BuildForbidden);
  assert.equal(e.message, "Operator required");
  assert.equal(e.cause, undefined);
  assert.equal(JSON.stringify(e), "{}");
  return true;
});

test("session-bound Library note transactions on private PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, request, select, session, admin, blocked, authority } = await reviewFixture(t, bin!);
  const { issueReviewGrant, exchangeReviewGrant, endReviewSession, submitLibraryReviewNote: submit } = authority;
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  run(`${member};
    INSERT INTO "BuildJob" (id,key,spec,approval,"updatedAt") VALUES ('job','work','{}','{"existing":true}',now());
    INSERT INTO "BuildNode" (id,spec,"updatedAt") VALUES ('library','{}',now());
    INSERT INTO "BuildMemoryEvent" ("projectId","subjectId",app,position,"eventId","recordId",revision,
      "expectedRevision",actor,"actorId",at,source,"sourceId",action,reason,kind,text,"evidenceSourceId","sourceRevision")
      VALUES ('estio-pilot','library','estio',1,'draft','policy',1,0,'owner','owner',now(),'review','r',
        'draft','intent','decision','Keep notes','source','v1'),
        ('estio-pilot','library','estio',2,'accept','policy',2,1,'owner','owner',now(),'review','r',
        'accept','approved',NULL,NULL,NULL,NULL)`);
  const work = () => Promise.all([db.buildJob.findMany(), db.buildMemoryEvent.findMany({ orderBy: { position: "asc" } }),
    db.buildTalk.findMany(), db.buildNode.findMany(), db.buildControl.findMany(), db.buildEdge.findMany()]);
  const before = await work();
  const tab = proof();
  const start = async () => {
    const grant = (await issueReviewGrant(request(), tab)).take();
    return (await exchangeReviewGrant(request(), tab, grant)).take();
  };
  let token = await start();
  const save = (input = body, reader = verify) => submit(request({ body: input }), tab, token, reader);
  const count = () => db.buildReviewNote.count();
  const read = (input = body) => db.buildReviewNote.findUniqueOrThrow({
    where: { projectId_eventId: { projectId, eventId: JSON.parse(input).eventId } },
  });

  await t.test("disabled, missing, uncertain, mismatched and malformed capture fail privately", async () => {
    delete process.env[enabled];
    await deny(save());
    process.env[enabled] = "1";
    await deny(save(body, async () => null));
    await deny(submit(request({ body }), tab, token, undefined as unknown as VerifyLibraryCapture));
    await deny(save(body, async () => { throw new Error("private-capture"); }));
    for (const change of [{ view: "trends" }, { routeTemplate: "/studio" }, { captured: null },
      { serving: { ...release, at: "yesterday" } }, { captured: { ...release, buildId: "old" } },
      { serving: release, captured: release, uncertain: true }]) {
      await deny(save(body, async () => ({ ...evidence, ...change }) as typeof evidence));
    }
    assert.equal(await count(), 0);
  });

  await t.test("bounded stream, duplicate keys, overrides and exact Estio authority", async () => {
    const invalid: Parameters<typeof request>[0][] = [
      { body: body.slice(0, -1) + ',"\\u0063omment":"duplicate"}' },
      { body: body.replace('"x":', '"x":0,"x":') }, { body: new Uint8Array([0xff]) },
      { body: body.padEnd(65537) }, { body, headers: { "content-length": "123" } },
      { body, url: endpoint + "?projectId=other" }, { body, headers: { host: "substo.com" } },
      { body, headers: { origin: "https://substo.com" } }, { body, headers: { "x-reviewer-id": "foreign" } },
      { body, headers: { "x-dearbuild-release": "forged" } }, { body, headers: { "x-project": "other" } },
    ];
    for (const options of invalid) await deny(submit(request(options), tab, token, verify));
    for (const field of ["projectId", "reviewerId", "userId", "editionKey", "release", "recordedAt", "locationId"]) {
      await deny(save(JSON.stringify({ ...original, [field]: "private" })));
    }
    let cancelled = false;
    const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(65536)); c.enqueue(new Uint8Array(1)); },
      cancel() { cancelled = true; } });
    await deny(submit(request({ body: stream }), tab, token, verify));
    assert.equal(cancelled, true);
    for (const [proofValue, secret] of [[proof(), token], [tab, proof()], [tab, (await issueReviewGrant(request(), tab)).take()]]) {
      await deny(submit(request({ body }), proofValue, secret, verify));
    }
    session.actor = {};
    await deny(save());
    session.actor = null;
    select("other-location");
    await deny(submit(request({ body, headers: { "x-studio-tenant": "other-location" } }), tab, token, verify));
    select(locationId);
    assert.equal(await count(), 0);
  });

  await t.test("only the original receipt survives an exact retry, without other authority", async () => {
    const tickets = await db.buildReviewTicket.findMany();
    const req = request({ body });
    const receipt = await submit(req, tab, token, async scope => {
      assert.deepEqual(scope, { projectId, reviewerId: admin.internalUserId, locationId, origin,
        edition: "estio", environment: "production", routeTemplate: "/studio/library" });
      return evidence;
    });
    const row = await read();
    assert.deepEqual(receipt, { eventId: original.eventId, recordedAt: row.recordedAt.toISOString() });
    assert.ok(Object.isFrozen(receipt));
    assert.throws(() => adminProject(receipt as unknown as typeof admin, "write"), BuildForbidden);
    assert.equal(row.comment, original.comment);
    assert.equal(row.goal, original.goal);
    assert.equal(row.pointX, 250);
    assert.equal(row.reviewerId, admin.internalUserId);
    assert.equal(row.requestFingerprint, createHash("sha256").update(body).digest("hex"));
    await deny(submit(req, tab, token, verify));
    assert.deepEqual(await save(), receipt);
    assert.deepEqual(await db.buildReviewTicket.findMany(), tickets);
    for (const input of [body + "\n", body.replace("0.2504", "0.2501"), body.replace("é", "\\u00e9"),
      body.replace("Keep", "Edit"), body.replace("add-source", "add-source-empty")]) await deny(save(input));
    for (const change of [{ at: "2026-12-19T13:00:00.123457+00:00" }, { slot: "green" as const },
      { buildId: "rebuilt" }, { fingerprint: "c".repeat(64) }, { revision: "e".repeat(40) }]) {
      const replacement = { ...release, ...change };
      await deny(save(body, async () => ({ ...evidence, serving: replacement, captured: replacement })));
    }
    assert.deepEqual(await read(), row);
    assert.equal(await count(), 1);
    const bytes = Buffer.from(fresh());
    const full = Buffer.concat([bytes, Buffer.alloc(65536 - bytes.length, 32)]);
    const split = bytes.indexOf("📝") + 1;
    const stream = new ReadableStream({ start(c) { c.enqueue(full.subarray(0, split)); c.enqueue(full.subarray(split)); c.close(); } });
    const exact = await submit(request({ body: stream }), tab, token, verify);
    assert.equal((await read(full.toString())).requestFingerprint, createHash("sha256").update(full).digest("hex"));
    assert.deepEqual(await save(full.toString()), exact);
  });

  await t.test("another session and another active reviewer cannot recover an existing receipt", async () => {
    const initial = await read(), n = await count();
    await deny(submit(request({ body }), tab, await start(), verify));
    const saved = { ...session };
    run(`INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','other-clerk');
         INSERT INTO access_request(realm,email,subject,state) VALUES ('estio','other@example.invalid','other-clerk','active');
         INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','other','OWNER')`);
    session.userId = "other-clerk";
    session.sessionId = "other-session";
    await deny(save());
    await deny(submit(request({ body }), tab, await start(), verify));
    Object.assign(session, saved);
    assert.deepEqual(await read(), initial);
    assert.equal(await count(), n);
    await save();
  });

  const memberLock = `SELECT 1 FROM "BuildProjectMember" WHERE "userId"='private-admin' FOR UPDATE`;
  const profileLock = "SELECT pg_advisory_xact_lock(hashtextextended('platform-youtube:estio:clerk',0))";
  const ticketLock = 'SELECT 1 FROM "BuildReviewTicket" FOR UPDATE';
  await t.test("competing transactions wait on the first insert, then match every byte or deny", async () => {
    for (const suffix of ["", " "]) {
      const input = fresh(), n = await count();
      let second!: ReturnType<typeof save>;
      const first = await blocked(memberLock, () => save(input), async tx => {
        second = save(input + suffix);
        void second.catch(() => {});
        // Observe the unique-index wait behind the blocked admission trigger.
        for (let i = 0; i < 200; i++) {
          const waiting = await tx.$queryRaw<unknown[]>`
            SELECT 1 FROM pg_locks a, pg_locks b
            WHERE NOT a.granted AND NOT b.granted AND b.locktype = 'transactionid'
              AND pg_backend_pid() = ANY(pg_blocking_pids(a.pid)) AND a.pid = ANY(pg_blocking_pids(b.pid))`;
          if (waiting.length) return;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail("second request did not wait for the first insert");
      });
      if (suffix) await deny(second);
      else assert.deepEqual(await second, first);
      assert.equal(await count(), n + 1);
      assert.equal(first.recordedAt, (await read(input)).recordedAt.toISOString());
    }
  });

  await t.test("distinct events from the same session both commit", async () => {
    const n = await count(), inputs = [fresh(), fresh()];
    const receipts = await Promise.all(inputs.map(input => save(input)));
    assert.equal(await count(), n + 2);
    assert.deepEqual(receipts.map(r => r.eventId), inputs.map(input => JSON.parse(input).eventId));
  });

  await t.test("the lookup checks every projected field even with authentic byte and capture digests", async () => {
    const { reviewNoteColumns } = await import("./review-note-storage");
    // Simulate inconsistent restored data. Only one of the sessions matches this request.
    const expected = await save();
    const saved = await read();
    const tickets = await db.buildReviewTicket.findMany({ where: { kind: "session" } });
    const data = (bytes: string, sessionVerifier: string) => reviewNoteColumns(Buffer.from(bytes), {
      projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin, environment: "production",
      sessionVerifier, release,
    })!;
    const matching = tickets.find(ticket => data(body, ticket.verifier).captureBinding === saved.captureBinding)!;
    for (const change of [{ pointX: 251 }, { goal: null }, { requestFingerprint: "0".repeat(64) }]) {
      const input = fresh();
      await db.buildReviewNote.create({ data: { ...data(input, matching.verifier), ...change } });
      await deny(save(input));
    }
    assert.deepEqual(await save(), expected);
  });

  await t.test("publication, capture and session changes while blocked veto inserts and receipts", async () => {
    const n = await count();
    for (const input of [fresh(), body]) {
      for (const lock of [ticketLock, profileLock]) {
        const mutable = { ...release, at: release.at as string };
        await deny(blocked(lock, () => save(input, async () => ({ ...evidence, serving: mutable, captured: mutable })),
          async () => { mutable.at = "2026-12-19T13:00:00.123457+00:00"; }));
      }
      let live = true;
      await deny(blocked(profileLock, () => save(input, async () => live ? evidence : null), async () => { live = false; }));
      const saved = session.sessionId;
      await deny(blocked(profileLock, () => save(input), async () => { session.sessionId = "changed"; }));
      session.sessionId = saved;
    }
    assert.equal(await count(), n);
    await save();
  });

  await t.test("expiry after an authority wait rolls back writes and suppresses original receipts", async () => {
    const n = await count();
    for (const input of [fresh(), body]) {
      run(`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp() - interval '599 seconds'`);
      await deny(blocked(profileLock, () => save(input), async tx => {
        await tx.$executeRaw`SELECT pg_sleep(1.05)`;
      }));
      await deny(save(input));
      run(`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp()`);
    }
    assert.equal(await count(), n);
    await save();
  });

  await t.test("deferred failure rolls back, aborted delivery keeps one receipt for an explicit retry", async () => {
    const input = fresh(), n = await count();
    const trigger = (statement: string) => run(`CREATE FUNCTION hold_note() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN ${statement}; RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_note AFTER INSERT ON "BuildReviewNote" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION hold_note()`);
    const drop = () => run('DROP TRIGGER hold_note ON "BuildReviewNote"; DROP FUNCTION hold_note()');
    trigger("RAISE EXCEPTION 'fixture private-session'");
    await deny(save(input));
    drop();
    assert.equal(await count(), n);
    const interrupted = (abort: AbortController) => submit(new Request(request({ body: input }),
      { signal: abort.signal }), tab, token, verify);
    const early = new AbortController();
    await deny(blocked(profileLock, () => interrupted(early), async () => early.abort()));
    assert.equal(await count(), n);
    trigger("PERFORM pg_advisory_xact_lock(9016)");
    const late = new AbortController();
    await deny(blocked("SELECT pg_advisory_xact_lock(9016)", () => interrupted(late), async tx => {
      const locked = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "BuildReviewTicket" FOR UPDATE SKIP LOCKED`;
      assert.equal(locked.length, (await tx.buildReviewTicket.count()) - 1);
      assert.deepEqual(await tx.$queryRaw`SELECT id FROM "User" WHERE id='private-admin' FOR UPDATE SKIP LOCKED`, []);
      late.abort();
    }));
    drop();
    assert.equal(await count(), n + 1);
    const saved = await read(input);
    session.actor = {};
    await deny(save(input));
    session.actor = null;
    await deny(save(input + " "));
    assert.deepEqual(await save(input), { eventId: saved.eventId, recordedAt: saved.recordedAt.toISOString() });
    assert.equal(await count(), n + 1);
  });

  await t.test("a competing commit cannot authorize a receipt after membership replacement", async () => {
    const input = fresh();
    const { reviewNoteColumns } = await import("./review-note-storage");
    // Make the session row unambiguous in this isolated fixture.
    run('DELETE FROM "BuildReviewTicket"');
    token = await start();
    const { verifier } = await db.buildReviewTicket.findFirstOrThrow();
    const data = reviewNoteColumns(Buffer.from(input), { projectId, reviewerId: admin.internalUserId,
      editionKey: "estio", origin, environment: "production", sessionVerifier: verifier, release })!;
    await deny(blocked(async tx => {
      await tx.buildReviewNote.create({ data });
    }, () => save(input), async tx => {
      await tx.$executeRaw`DELETE FROM "BuildProjectMember" WHERE "userId"='private-admin'`;
      await tx.$executeRawUnsafe(member);
    }));
    assert.deepEqual((await read(input)).captureBinding, data.captureBinding);
    await deny(save(input));
    token = await start();
    await deny(save(input));
  });

  await t.test("revocation during a wait denies the winner lookup and new submissions", async () => {
    const existing = fresh();
    await save(existing);
    const n = await count(), saved = await read(existing);
    for (const input of [existing, fresh()]) {
      await deny(blocked(memberLock, () => save(input), async tx => {
        await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`;
      }));
      run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "userId"='private-admin'`);
      await deny(save(input));
      token = await start();
    }
    await deny(blocked(profileLock, () => save(fresh()), async tx => {
      await tx.$executeRaw`INSERT INTO studio.platform_profile_deletions VALUES ('estio','clerk')`;
    }));
    run("DELETE FROM studio.platform_profile_deletions");
    await deny(blocked('SELECT id FROM "User" FOR UPDATE', () => save(fresh()), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id='private-admin'`;
    }));
    run(`UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'; ${team}`);
    token = await start();
    await deny(blocked('SELECT 1 FROM "UserLocationRole" FOR UPDATE', () => save(fresh()), async tx => {
      await tx.$executeRaw`DELETE FROM "UserLocationRole"`;
      await tx.$executeRaw`DELETE FROM "_LocationToUser"`;
    }));
    assert.equal(await count(), n);
    assert.deepEqual(await read(existing), saved);
  });

  await t.test("End wins a ticket wait, immutable notes, work and decisions survive", async () => {
    token = await start();
    const input = fresh();
    await save(input);
    const notes = () => db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } });
    const saved = await notes();
    await deny(blocked('DELETE FROM "BuildReviewTicket"', () => save(input), async () => {}));
    await deny(save(fresh()));
    token = await start();
    await deny(save(input));
    await endReviewSession(request(), tab, token);
    await deny(save(fresh()));
    assert.deepEqual(await notes(), saved);
    assert.deepEqual(await work(), before);
  });
});
