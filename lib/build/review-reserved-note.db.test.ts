import assert from "node:assert/strict";
import { createHash, createHmac, createSecretKey, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { cookiePrefix, launchHeader } from "../auth/dearbuild-review-http";
import { BuildForbidden } from "./project-access";
import type { Publication } from "./release-publication";
import { locationId, member, origin, reviewFixture } from "./review-authority.test.fixture";
import type { LaunchDependencies, ReservedNoteEvidence } from "./review-launch-evidence";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const random = (size = 32) => randomBytes(size).toString("hex");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const deny = (attempt: Promise<unknown>) => assert.rejects(attempt, (e: unknown) =>
  e instanceof BuildForbidden && e.message === "Operator required" && !e.cause && JSON.stringify(e) === "{}");
const page = { path: "/studio/library", searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const target = { origin, routeTemplate: page.path, view: "saved-sources" } as const;
const scope = { projectId: "estio-pilot", reviewerId: "private-admin", locationId, origin,
  environment: "production", edition: "estio", routeTemplate: page.path } as const;
const first: Publication = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  slot: "blue", at: "2026-12-20T13:00:00.123456+00:00" };
const repeated = { ...first, at: "2026-12-20T13:00:00.123457+00:00" };
const generation = random(16);
const selection = "active_location_id=" + locationId;
const actionHeader = "x-dearbuild-review-action", proofHeader = "x-dearbuild-review-proof";
const fetchHeaders = { "sec-fetch-mode": "same-origin", "sec-fetch-site": "same-origin",
  "sec-fetch-dest": "empty", cookie: selection };
const note = () => JSON.stringify({ eventId: randomUUID(), comment: "Keep Café 📝",
  selection: { kind: "page", routeTemplate: page.path, viewportClass: "wide" } });
type Tab = { launch: string; proof: string; session: string };
const tabProof = (tab: Tab) => hash("dearbuild.review.http.v1:" + tab.launch + ":" + tab.proof);
const correlation = (tab: Tab) => createHmac("sha256", Buffer.from(tab.session, "hex"))
  .update("dearbuild.review.capture.v1:" + tabProof(tab)).digest("hex");
const credentials = (tab: Tab) => ({ [launchHeader]: tab.launch, [proofHeader]: tab.proof,
  cookie: selection + "; " + cookiePrefix + tab.launch + "=s." + tab.session });

test("reserved Library notes on private PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, blocked, request, ambient, session, authority } = await reviewFixture(t, bin!);
  const { handleReviewPost } = await import("./review-post");
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  process.env[enabled] = "1";
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  run(`${member}; CREATE TABLE admission (generation text, serving jsonb, open boolean);
    INSERT INTO admission VALUES ('${generation}', '${JSON.stringify(first)}', true)`);
  type Admission = { generation: string; serving: Publication; open: true };
  async function active(tx?: Prisma.TransactionClient) {
    const rows = tx ? await tx.$queryRaw<Admission[]>`SELECT * FROM admission FOR SHARE`
      : await db.$queryRaw<Admission[]>`SELECT * FROM admission`;
    assert.equal(rows.length, 1);
    return { ...target, method: "POST", ...rows[0] } as const;
  }
  const key = createSecretKey(randomBytes(32));
  const post = (action: string, extra: Record<string, string>, body?: string) =>
    request({ headers: { ...fetchHeaders, [actionHeader]: action,
      referer: origin + (["issue", "begin"].includes(action) ? "/dearbuild" : page.path), ...extra }, body });

  async function start(reserved = true): Promise<Tab> {
    const seed = random(), commitment = hash("library-v1:" + seed);
    const deps = (action: "begin" | "render" | "collect" | "exchange"): LaunchDependencies => ({
      key, read: async (_, tx) => action === "render"
        ? { ...await active(tx), action, originalTarget: page.path, initialDocument: true,
          rendered: first, form: "reserved=" + commitment + "\r\n" }
        : { ...await active(tx), action, originalTarget: "/api/build/review" },
    });
    const text = { "content-type": "text/plain;charset=UTF-8" };
    if (reserved) await authority.beginLibraryReviewLaunch(post("begin", { ...text, "content-length": "75" },
      "library-v1:" + commitment), deps("begin"));
    const h = ambient();
    for (const name of [...h.keys()]) h.delete(name);
    const navigation = { host: "estio.co", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", "sec-fetch-dest": "document",
      referer: origin + "/dearbuild", cookie: selection, ...(reserved
        ? { origin, "content-type": "text/plain", "content-length": "75" } : { "sec-fetch-user": "?1" }) };
    for (const [name, value] of Object.entries(navigation)) h.set(name, value);
    let reference: string;
    if (reserved) {
      const id = await authority.renderLibraryReviewLaunch(page, deps("render"));
      assert.ok(id);
      reference = (await authority.collectLibraryReviewLaunch(post("collect", { ...text, "content-length": "97" },
        id + ":" + seed), deps("collect"))).take();
    } else {
      const initial = await authority.openLibraryReviewDocument(page, async () => ({ ...target, serving: first,
        method: "GET", originalTarget: page.path, initialDocument: true, rendered: first }));
      assert.ok(initial);
      reference = initial.take();
    }
    const proof = random();
    const readServing = async () => ({ ...target, serving: first });
    const grant = await handleReviewPost(post("issue", {
      [proofHeader]: hash("dearbuild.review.document.v1:" + reference + ":" + proof),
    }), { readServing, readLiveView: async () => null });
    assert.equal(grant.status, 204);
    const launch = grant.headers.get(launchHeader)!;
    const exchange = post("exchange", { [launchHeader]: launch, [proofHeader]: proof,
      "x-dearbuild-review-document": reference, cookie: selection + "; " + grant.headers.get("set-cookie")!.split(";")[0] });
    const issued = reserved
      ? await authority.exchangeReservedLibraryReviewDocument(exchange, reference, deps("exchange").read)
      : await authority.exchangeLibraryReviewDocument(exchange, reference, readServing);
    return { launch, proof, session: issued.take() };
  }

  function evidence(tab: Tab, prepared: string, captured = first, observed = generation): ReservedNoteEvidence {
    const sample = { ...target, generation: observed, captured, sessionBinding: correlation(tab),
      requestFingerprint: hash(prepared) };
    return {
      async readAdmission(expected, tx) {
        assert.ok(Object.isFrozen(expected));
        assert.deepEqual(expected, scope);
        return { ...await active(tx), action: "note", originalTarget: "/api/build/review" };
      },
      async readCapture(req, expected) {
        assert.ok(req.bodyUsed && Object.isFrozen(expected));
        assert.deepEqual(expected, scope);
        return sample;
      },
    };
  }
  const submit = authority.submitReservedLibraryReviewNote;
  const save = (tab: Tab, bytes: string, readers = evidence(tab, bytes), extra = {}) =>
    submit(post("note", { ...credentials(tab), ...extra }, bytes), readers);
  const count = () => db.buildReviewNote.count();
  const ticketLock = 'SELECT 1 FROM "BuildReviewTicket" FOR UPDATE';
  const profileLock = "SELECT pg_advisory_xact_lock(hashtextextended('platform-youtube:estio:clerk',0))";
  const a = await start(), b = await start();
  const body = note();

  await t.test("the selected tab, independent capture and exact prepared bytes must agree", async () => {
    const readers = evidence(a, body);
    delete process.env[enabled];
    await deny(save(a, body));
    process.env[enabled] = "1";
    await deny(save(a, body, undefined, { [proofHeader]: b.proof }));
    await deny(save(a, body, undefined, { [launchHeader]: b.launch, cookie: credentials(b).cookie }));
    await deny(save({ ...a, proof: b.proof }, body));
    await deny(save({ ...a, session: b.session }, body));
    await deny(save(a, body, evidence(b, body)));
    await deny(save(a, body + " ", readers));
    await deny(save(a, body, evidence(a, body, repeated)));
    await deny(save(a, body, evidence(a, body, first, random(16))));
    await deny(save(a, body, { ...readers, readCapture: async () => null }));
    await deny(save(a, body, { ...readers, readAdmission: async () => null }));
    await deny(save(a, body, { ...readers, readCapture: async () => { throw new Error(a.session); } }));
    await deny(save(a, body, {} as ReservedNoteEvidence));
    for (const change of [{ open: false }, { method: "GET" }, { originalTarget: "/api/build/review?" },
      { action: "exchange" }, { generation: undefined }, { extra: true }]) {
      await deny(save(a, body, { ...readers, readAdmission: async (...args) =>
        ({ ...await readers.readAdmission(...args), ...change }) as Awaited<ReturnType<typeof readers.readAdmission>> }));
    }
    for (const change of [{ view: "trends" }, { origin: "https://substo.com" }, { generation: undefined },
      { sessionBinding: undefined }, { requestFingerprint: undefined }, { unknown: true }]) {
      await deny(save(a, body, { ...readers, readCapture: async (...args) =>
        ({ ...await readers.readCapture(...args), ...change }) as Awaited<ReturnType<typeof readers.readCapture>> }));
    }
    for (const extra of [{ "x-generation": generation }, { "x-session-binding": correlation(a) },
      { "x-request-fingerprint": hash(body) }, { "x-dearbuild-review-document": random() },
      { "x-publication": first.at }, { rsc: "1" }, { cookie: credentials(a).cookie + "; " + credentials(a).cookie }]) {
      await deny(save(a, body, readers, extra));
    }
    for (const input of [body + " ".repeat(65536), body.replace("{", '{"generation":"claimed",'),
      body.replace("{", '{"comment":"duplicate",')]) await deny(save(a, input));
    assert.equal(await count(), 0);
  });

  await t.test("neither session-only nor publication-only admission can substitute in either direction", async () => {
    const plain = { ...a, launch: random(16) };
    const grant = (await authority.issueReviewGrant(request(), tabProof(plain))).take();
    plain.session = (await authority.exchangeReviewGrant(request(), tabProof(plain), grant)).take();
    await deny(save(plain, body));
    await deny(save(await start(false), body));
    await deny(authority.submitLibraryReviewNote(request({ body }), tabProof(a), a.session, async () => ({
      routeTemplate: page.path, view: target.view, serving: first, captured: first,
    })));
    assert.equal((await handleReviewPost(post("note", credentials(a), body), {
      readServing: async () => ({ ...target, serving: first }),
      readLiveView: async () => ({ ...target, captured: first }),
    })).status, 403);
    assert.equal(await count(), 0);
  });

  await t.test("matching replacement evidence cannot repair the original opening", async () => {
    for (const [publication, next] of [[first, random(16)], [repeated, generation]] as const) {
      run(`UPDATE admission SET generation='${next}', serving='${JSON.stringify(publication)}'`);
      await deny(save(a, body, evidence(a, body, publication, next)));
    }
    run(`UPDATE admission SET generation='${generation}', serving='${JSON.stringify(first)}'`);
    assert.equal(await count(), 0);
  });

  await t.test("pre-commit interruption rolls back and deferred commit holds the deployment and ticket locks", async () => {
    const interrupt = (abort: AbortController) => submit(new Request(post("note", credentials(a), body),
      { signal: abort.signal }), evidence(a, body));
    const early = new AbortController();
    await deny(blocked(profileLock, () => interrupt(early), async () => early.abort()));
    assert.equal(await count(), 0);
    run(`CREATE FUNCTION hold_note() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9016); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_note AFTER INSERT ON "BuildReviewNote" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION hold_note()`);
    const late = new AbortController();
    await deny(blocked("SELECT pg_advisory_xact_lock(9016)", () => interrupt(late), async tx => {
      assert.deepEqual(await tx.$queryRaw`SELECT 1 FROM admission FOR UPDATE SKIP LOCKED`, []);
      const available = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "BuildReviewTicket" FOR UPDATE SKIP LOCKED`;
      assert.equal(available.length, (await tx.buildReviewTicket.count()) - 1);
      late.abort();
    }));
    run('DROP TRIGGER hold_note ON "BuildReviewNote"; DROP FUNCTION hold_note()');
    assert.equal(await count(), 1);
    const saved = await db.buildReviewNote.findFirstOrThrow();
    assert.equal(saved.requestFingerprint, hash(body));
    assert.equal(saved.reviewerId, scope.reviewerId);
    for (const value of [generation, a.launch, a.proof, a.session, correlation(a)]) assert.ok(!JSON.stringify(saved).includes(value));
    await deny(save(a, body + " "));
    await deny(save(b, body));
    const receipt = await save(a, body);
    assert.deepEqual(receipt, { eventId: saved.eventId, recordedAt: saved.recordedAt.toISOString() });
    assert.ok(Object.isFrozen(receipt));
    assert.equal(await count(), 1);
  });

  await t.test("ticket, deployment and profile waits veto inserts and exact receipt recovery", async () => {
    for (const input of [note(), body]) {
      const readers = evidence(a, input);
      let visible = true;
      await deny(blocked(profileLock, () => save(a, input, { ...readers,
        readCapture: async (...args) => visible ? readers.readCapture(...args) : null,
      }), async tx => {
        assert.deepEqual(await tx.$queryRaw`SELECT 1 FROM admission FOR UPDATE SKIP LOCKED`, []);
        visible = false;
      }));
      await deny(blocked(ticketLock, () => save(a, input), async tx => {
        await tx.$executeRaw`UPDATE admission SET serving=${JSON.stringify(repeated)}::jsonb`;
      }));
      run(`UPDATE admission SET serving='${JSON.stringify(first)}'`);
      await deny(blocked("SELECT 1 FROM admission FOR UPDATE", () => save(a, input), async tx => {
        await tx.$executeRaw`UPDATE admission SET generation=${random(16)}`;
      }));
      run(`UPDATE admission SET generation='${generation}'`);
      await deny(blocked(profileLock, () => save(a, input), async () => { session.actor = {}; }));
      session.actor = null;
      await deny(blocked(ticketLock, () => save(a, input), async () => { ambient().set(proofHeader, b.proof); }));
    }
    assert.equal(await count(), 1);
    await save(a, body);
  });

  await t.test("a cutover during the last unlocked capture read suppresses receipt delivery", async () => {
    const readers = evidence(a, body);
    let locked = false, delivery = false;
    await deny(save(a, body, {
      async readAdmission(expected, tx) {
        if (tx) locked = true;
        else if (locked) delivery = true;
        return readers.readAdmission(expected, tx);
      },
      async readCapture(req, expected) {
        if (delivery) await db.$executeRaw`UPDATE admission SET generation=${random(16)}`;
        return readers.readCapture(req, expected);
      },
    }));
    assert.ok(delivery);
    assert.equal(await count(), 1);
    run(`UPDATE admission SET generation='${generation}'`);
  });

  await t.test("expiry, End and membership replacement cannot recover a receipt or save another event", async () => {
    await deny(blocked(ticketLock, () => save(a, body), async tx => {
      await tx.$executeRaw`UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp() - interval '600 seconds'`;
    }));
    await deny(save(a, note()));
    await deny(save(a, body));
    run('UPDATE "BuildReviewTicket" SET "issuedAt"=clock_timestamp()');
    await authority.endReviewSession(request(), tabProof(b), b.session);
    await deny(save(b, note()));
    await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => save(a, note()), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
    }));
    await deny(save(a, body));
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await deny(save(a, body));
    await deny(save(a, note()));
    assert.equal(await count(), 1);
    assert.equal(await db.buildJob.count() + await db.buildTalk.count() + await db.buildMemoryEvent.count(), 0);
  });
});
