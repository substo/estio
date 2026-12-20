import assert from "node:assert/strict";
import { createHash, createSecretKey, randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import test from "node:test";
import { PrismaClient, type Prisma } from "@prisma/client";
import { cookiePrefix, launchHeader } from "../../lib/auth/dearbuild-review-http";
import { BuildForbidden } from "../../lib/build/project-access";
import { locationId, member, origin, reviewFixture } from "../../lib/build/review-authority.test.fixture";
import type { LaunchDependencies, ReservedNoteEvidence } from "../../lib/build/review-launch-evidence";
import { admissionGrants, blue, green, purgeEphemeral, rehearsal } from "./operator.fixture";

test("simulated operator and real reserved saves", async t => {
  const { db, sql, url, request, authority, blocked, dir } =
    await reviewFixture(t, process.env.DEARBUILD_TEST_PG_BIN!, "admission");
  const operator = new PrismaClient({ datasourceUrl: url.replace("estio_review_app@", "estio_review_operator@") });
  t.after(() => operator.$disconnect());
  const run = (query: string) => sql("-qAtc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  run(admissionGrants);
  const rig = await rehearsal(t, dir, operator, db);
  const { readReviewPublication } = await import("../../lib/build/review-publication-admission");
  const read = (tx?: Prisma.TransactionClient) => readReviewPublication(rig.local, tx);
  // Same synthetic document and Clerk inputs as the admission suite. The
  // capture freezes the original opening before any note request exists.
  const { handleReviewPost } = await import("../../lib/build/review-post");
  const { launchProof, captureCorrelation } = await import("../../lib/build/review-document-evidence");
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
    const opening = await read();
    assert.ok(opening);
    const seed = randomBytes(32).toString("hex"), commitment = hash("library-v1:" + seed);
    const deps = (action: "begin" | "render" | "collect" | "exchange"): LaunchDependencies => ({
      key, read: async (_, tx) => {
        const sample = await read(tx);
        if (!sample) return null;
        const common = { ...target, ...sample, method: "POST" } as const;
        return action === "render" ? { ...common, action, originalTarget: page.path, initialDocument: true,
          rendered: opening.serving, form: "reserved=" + commitment + "\r\n" }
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
    const capture = { ...target, generation: opening.generation, captured: opening.serving,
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

  let lease = rig.acquire();
  assert.throws(rig.acquire, /Lease unavailable/);
  assert.equal(await rig.sample(), null);
  await assert.rejects(lease.publish(blue), /Close required/);
  await lease.close();
  await lease.publish(blue);
  await lease.routeTo("blue");
  const original = await lease.open(blue);
  const old = await launch();
  const unsaved = await launch();

  await t.test("no file or route change while a deferred save holds admission", async () => {
    run(`CREATE FUNCTION hold_note() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9016); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_note AFTER INSERT ON "BuildReviewNote" DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION hold_note()`);
    let closing: Promise<string> | undefined;
    const before = [...rig.mutations];
    await assert.rejects(blocked("SELECT pg_advisory_xact_lock(9016)", () => old.save({
      async readAdmission(scope, tx) {
        if (!tx && closing) await closing;
        return old.readers.readAdmission(scope, tx);
      },
    }), async () => {
      closing = lease.close();
      for (let n = 0; n < 200; n++) {
        if (run(`SELECT EXISTS (SELECT FROM pg_stat_activity w JOIN pg_stat_activity b
            ON b.pid = ANY(pg_blocking_pids(w.pid)) WHERE w.usename = 'estio_review_operator'
              AND b.usename = 'estio_review_app')`) === "t") break;
        assert.ok(n < 199, "Close never waited for the save");
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      await assert.rejects(lease.publish(green), /Operation pending/);
      await assert.rejects(lease.routeTo("green"), /Operation pending/);
      assert.deepEqual(rig.mutations, before);
      assert.deepEqual(await rig.local(), blue);
      assert.equal(await db.buildReviewNote.count(), 0);
    }), BuildForbidden);
    assert.ok(closing);
    await closing;
    assert.equal(await rig.sample(), null);
    assert.equal(await db.buildReviewNote.count(), 1);
    await assert.rejects(unsaved.save(), BuildForbidden);
  });

  await t.test("interrupted route change, owner loss, stale challenge and exact rollback", async () => {
    await assert.rejects(lease.close(true), /Closure reply lost/);
    await assert.rejects(lease.stage(green), /Close required/);
    const stale = await lease.close();
    await lease.stage(green);
    await lease.switchLink(green);
    assert.equal(await rig.local(), null);
    await lease.routeTo("green");
    assert.deepEqual(await rig.request("green"), green);
    assert.equal(await rig.local(), null);
    lease.lose();
    await assert.rejects(lease.publish(green), /Lost lease/);
    await assert.rejects(lease.open(blue), /Lost lease/);
    assert.equal(await rig.sample(), null);
    lease = rig.acquire();
    await assert.rejects(lease.routeTo("blue"), /Close required/);
    await lease.close();
    await assert.rejects(lease.open(blue), /Local identity unavailable/);
    await lease.close();
    await lease.routeTo("blue");
    await lease.switchLink(blue);
    const evidence = JSON.stringify(await rig.observations(blue));
    await assert.rejects(operator.$executeRaw`SELECT review_admission.open_gate(${stale}::uuid, ${evidence})`, /Close required/);
    assert.equal(await rig.sample(), null);
    await lease.change("purge", () => purgeEphemeral(db));
    assert.notEqual(await lease.open(blue), original);
    await assert.rejects(old.save(), BuildForbidden);
    await assert.rejects(unsaved.save(), BuildForbidden);
  });

  await t.test("loss during open rolls back and loss of its reply requires another close", async () => {
    await lease.close();
    await assert.rejects(lease.open(blue, { beforeCommit: () => {
      lease.lose();
      assert.throws(rig.acquire, /Lease unavailable/);
    } }), /Lost lease/);
    assert.equal(await rig.sample(), null);
    lease = rig.acquire();
    await lease.close();
    await assert.rejects(lease.open(blue, { discardReply: true }), /reply lost/);
    // Inspect only as a control. A lost reply can leave PostgreSQL OPEN.
    const ambiguous = await rig.sample();
    assert.ok(ambiguous);
    await assert.rejects(lease.publish(green), /Close required/);
    await assert.rejects(lease.open(blue), /Close required/);
    await lease.close();
    assert.equal(await rig.sample(), null);
    assert.notEqual(await lease.open(blue), ambiguous.generation);
  });

  const previousTab = await launch();
  await t.test("the same publication under a new generation rejects a still-live original ticket", async () => {
    await lease.close();
    const generation = await lease.open(blue);
    assert.notEqual(generation, previousTab.capture.generation);
    assert.equal(await db.buildReviewTicket.count(), 1);
    await assert.rejects(previousTab.save(), BuildForbidden);
    await assert.rejects(previousTab.save({ readCapture: async () => ({ ...previousTab.capture, generation }) }), BuildForbidden);
  });

  const current = await launch();
  await t.test("fresh destination, payload, time, marker and request are mandatory", async () => {
    await lease.close();
    await lease.routeTo("green");
    await assert.rejects(lease.open(blue), /Route mismatch/);
    await lease.close();
    await lease.routeTo("blue");
    await lease.switchTo(green);
    const marker = rig.web.artifact("estio-published");
    await lease.change("bad-marker", () => writeFile(marker, blue.revision + "\n"));
    await assert.rejects(lease.open(green), /Local identity unavailable/);
    await lease.close();
    await lease.change("repair-marker", () => writeFile(marker, green.revision + "\n"));
    const binary = dir + "/green.bin";
    const bytes = await readFile(binary);
    await lease.change("wrong-artifact", () => writeFile(binary, "old responder"));
    await assert.rejects(lease.open(green), /Invalid publication/);
    assert.equal(await rig.sample(), null);
    await lease.close();
    await lease.change("repair-artifact", () => writeFile(binary, bytes));
    rig.faults.wrongDestination = true;
    await assert.rejects(lease.open(green), /Invalid publication/);
    rig.faults.wrongDestination = false;
    await lease.close();
    rig.faults.replay = true;
    await assert.rejects(lease.open(green), /Stale response/);
    rig.faults.replay = false;
    await lease.close();
    rig.faults.wrongTime = true;
    await assert.rejects(lease.open(green), /Invalid publication/);
    rig.faults.wrongTime = false;
    assert.equal(await read(), null);
    await lease.close();
    await lease.open(green);
    await assert.rejects(current.save(), BuildForbidden);
    const fresh = await launch();
    assert.deepEqual(await fresh.save(), await fresh.save());
    assert.equal(await db.buildReviewNote.count(), 2);
    // Age the synthetic session in PostgreSQL, without advancing the host clock.
    run(`UPDATE "BuildReviewTicket" SET "issuedAt" = clock_timestamp() - interval '10 minutes' WHERE kind='session'`);
    await assert.rejects(fresh.save(), BuildForbidden);
    assert.ok(await db.buildReviewTicket.count());
  });

  await t.test("return to blue after green preserves both originals and requires a new Review", async () => {
    const tab = await launch();
    const notes = () => db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } });
    const before = await notes();
    await lease.close();
    await lease.change("purge", () => purgeEphemeral(db));
    await lease.switchTo(blue);
    const generation = await lease.open(blue);
    assert.notEqual(generation, original);
    await assert.rejects(tab.save(), BuildForbidden);
    await assert.rejects(current.save(), BuildForbidden);
    assert.deepEqual(await notes(), before);
    const fresh = await launch();
    await fresh.save();
    assert.equal(await db.buildReviewNote.count(), 3);
    await lease.close();
    await lease.change("purge", () => purgeEphemeral(db));
    lease.lose();
  });
});
