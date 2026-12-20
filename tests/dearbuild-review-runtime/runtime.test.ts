import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { launchHeader } from "../../lib/auth/dearbuild-review-http";
import { body, origin } from "../../lib/build/review-authority.test.fixture";
import { prepareLibraryReviewNote } from "../../lib/build/review-note";
import { client, credential, direct } from "./client.fixture";
import { checkProxy } from "./proxy.fixture";
import { template } from "./artifact.fixture";
import { setup } from "./database.fixture";
import { next, proxyConfig } from "./runtime.fixture";

const random = (bytes = 32) => randomBytes(bytes).toString("hex");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const proofHeader = "x-dearbuild-review-proof";
function attempt() {
  const seed = random(), commitment = hash("library-v1:" + seed);
  return { seed, commitment, begin: "library-v1:" + commitment, form: "reserved=" + commitment + "\r\n" };
}

test("Caddy runs the checked-in matcher with original and Review-only controls on each slot", () => {
  for (const slot of [3001, 3002] as const) {
    const original = proxyConfig(49152, slot, "test", "original");
    const review = proxyConfig(49152, slot, "test", "review-only");
    const candidate = proxyConfig(49152, slot, "test", "candidate");
    const source = readFileSync("Caddyfile", "utf8");
    const rule = source.match(/\t@owner_posts \{[\s\S]*?(?=\n\treverse_proxy localhost:3002)/)?.[0];
    assert.ok(rule && candidate.includes(rule));
    assert.ok(candidate.includes("protocols h1 h2"));
    assert.ok(!original.includes('"/api/build/review"') && !original.includes('"/studio/library"'));
    assert.equal(review.replace(', "/api/build/review"', ""), original);
    assert.ok(review.includes('"/api/build/review"') && !review.includes('"/studio/library"'));
    assert.ok(candidate.includes('"/api/build/review", "/studio/library"'));
    assert.deepEqual(candidate.match(/reverse_proxy .+/g), ["reverse_proxy 127.0.0.1:" + slot]);
    assert.ok(candidate.includes("bind 127.0.0.1") && candidate.includes("auto_https off") && candidate.includes("admin off"));
  }
});

test(direct ? "direct Next listener controls" : "local TLS Caddy and production Next", async t => {
  const { fixture, db, sql, url, ready, prepare } = await setup(t);
  const count = () => db.buildReviewLaunch.count();
  for (const port of [3001, 3002] as const) {
    const slot = port === 3001 ? "blue" : "green";
    if (!direct) await t.test(slot + " TLS authority, exact targets and ordinary Studio traffic", t => checkProxy(t, fixture, port));
    const { publication, ticket, open, close } = await prepare(port);
    const initial = await count();
    const notes = await db.buildReviewNote.count();
    const first = attempt();
    await t.test(slot + " disabled middleware blocks before dispatch", async t => {
      await next(t, fixture, port, url, "disabled");
      const original = await client(t, fixture, port, "original");
      const send = await client(t, fixture, port, "candidate");
      assert.deepEqual((await original("begin", 404, first.begin)).trace, ["absent", "slot"]);
      assert.deepEqual((await send("begin", 404, first.begin)).trace, ["public"]);
    });
    await t.test(slot + " unchanged POST with null evidence refuses reservations", async t => {
      await next(t, fixture, port, url, "null");
      const send = await client(t, fixture, port, "candidate");
      const original = await client(t, fixture, port, "original");
      assert.deepEqual((await original("begin", 404, first.begin)).trace, ["absent", "slot"]);
      // The original rule passed the caller port through. Probe only the closed production route.
      assert.deepEqual((await original("begin", 403, first.begin, { "x-forwarded-port": "443" })).trace, ["public", "null"]);
      if (!direct) {
        const conflict = { "x-forwarded-port": ["80", "8443"] };
        assert.deepEqual((await send("begin", 403, first.begin, conflict)).trace, ["public", "null"]);
        assert.deepEqual((await send("begin", 404, first.begin, {}, "/api/build/review?x=1")).trace, ["absent", "slot"]);
        for (const suffix of ["?", "?_rsc=test", "?x=1"]) {
          const denied = await send("begin", 404, first.begin, { "x-forwarded-port": "443" }, "/api/build/review" + suffix);
          assert.deepEqual(denied.trace, ["absent", "slot"]);
        }
      }
      for (const action of ["begin", "cancel", "collect"] as const) {
        const bytes = action === "collect" ? random(16) + ":" + first.seed : first.begin;
        assert.deepEqual((await send(action, 403, bytes)).trace, ["public", "null"]);
      }
      assert.equal(await count(), initial);
    });
    await t.test(slot + " injected handler and reservation service", async t => {
      await next(t, fixture, port, url, "reserved");
      let generation = await open(ticket);
      const original = await client(t, fixture, port, "original");
      const review = await client(t, fixture, port, "review-only");
      const send = await client(t, fixture, port, "candidate");
      await t.test("missing port stops Begin before dispatch and blocks Library admission independently", async () => {
        assert.deepEqual((await original("begin", 404, first.begin)).trace, ["absent", "slot"]);
        assert.equal(await count(), initial);
        rmSync(join(fixture.cwd, "studio.json"), { force: true });
        assert.deepEqual((await review("begin", 403, first.begin)).trace, ["public", "route"]);
        assert.equal(await count(), initial);
        fixture.write("studio.json", ready);
        sql("-c", "INSERT INTO studio.studio_knowledge_erasure_installation(ledger_id) VALUES (gen_random_uuid())");
        await review("begin", 403, first.begin);
        sql("-c", "DELETE FROM studio.studio_knowledge_erasure_installation");
        assert.deepEqual((await review("begin", 204, first.begin)).trace, ["public", "route"]);
        const denied = await review("render", 403, first.form);
        assert.deepEqual(denied.trace, ["absent", "navigation-denied", "rejected", "slot"]);
        assert.equal(await db.buildReviewLaunch.count({ where: { commitment: first.commitment, state: "reserved" } }), 1);
        await review("cancel", 204, first.begin);
        await review("begin", 403, first.begin);
        await send("render", 403, first.form);
        assert.equal(await db.buildReviewLaunch.count({ where: { commitment: first.commitment, state: "cancelled" } }), 1);
      });

      const launch = attempt();
      await t.test("wrong context, duplicate action and closed admission leave no reservation", async () => {
        await send("begin", 404, launch.begin, { origin: "https://other.invalid" });
        await send("begin", 404, launch.begin, { "x-dearbuild-review-action": ["begin", "begin"] });
        await send("begin", 404, launch.begin, { "x_forwarded_port": "443" });
        await send("begin", 404, launch.begin, { origin: [origin, origin] });
        await send("begin", 403, launch.begin, { "user-agent": "anonymous" });
        await send("begin", 403, launch.begin, { "user-agent": "acting" });
        const challenge = await close();
        await send("begin", 403, launch.begin);
        generation = await open(challenge);
        assert.equal(await count(), initial + 1);
      });

      await t.test("the destination port and publication must match the route", async () => {
        fixture.write("unbound", "");
        await send("begin", 403, launch.begin);
        assert.equal(readFileSync(join(fixture.cwd, "unbound"), "utf8"), "listener\n");
        rmSync(join(fixture.cwd, "unbound"));
        await send("begin", 403, launch.begin, { "x-extra": "untrusted" });
        for (const patch of [{ slot: port === 3001 ? "green" : "blue" }, { buildId: "another" }]) {
          fixture.write("route.json", JSON.stringify({ ...publication, ...patch }));
          await send("begin", 403, launch.begin);
        }
        fixture.write("route.json", JSON.stringify(publication));
        assert.equal(await count(), initial + 1);
      });

      await send("begin", 204, launch.begin);
      fixture.write("rendered.json", JSON.stringify({ ...publication, template, at: "2026-12-20T13:00:00.123457+00:00" }));
      await send("render", 403, launch.form);
      fixture.write("rendered.json", JSON.stringify({ ...publication, template }));
      await send("render", 403, attempt().form);
      await send("render", 403, launch.form, { "x_forwarded_port": "443" });
      await send("render", 403, launch.form, { "next-action": "example" });
      await send("render", 403, launch.form, { origin: [origin, origin] });
      const rendered = await send("render", 200, launch.form);
      assert.ok(/^[0-9a-f]{32}$/.test(rendered.body));
      await send("render", 403, launch.form);
      const delivery = rendered.body + ":" + launch.seed;
      await send("collect", 403, rendered.body + ":" + random());
      const reference = await send("collect", 200, delivery);
      assert.ok(reference.headers["content-type"] === "text/plain" && /^[0-9a-f]{64}$/.test(reference.body));
      await send("collect", 403, delivery);
      assert.equal(await db.buildReviewLaunch.count({ where: { commitment: launch.commitment, state: "collected" } }), 1);
      const proof = random();
      const issued = await send("issue", 204, body, { [proofHeader]: hash("dearbuild.review.document.v1:" + reference.body + ":" + proof) });
      const selector = issued.headers[launchHeader];
      assert.ok(typeof selector === "string" && /^[89a-f][0-9a-f]{31}$/.test(selector));
      const tab = { [launchHeader]: selector, [proofHeader]: proof };
      const grant = { ...tab, cookie: credential(issued, selector, "g").cookie, "x-dearbuild-review-document": reference.body };
      const session = credential(await send("exchange", 204, body, grant), selector, "s");
      await send("exchange", 403, body, grant);
      const verified = { ...tab, cookie: session.cookie };
      await send("check", 204, body, verified);

      await send("check", 403, body, { ...verified, [proofHeader]: random() });
      const comment = "Check Café 📝\r\n";
      const draft = prepareLibraryReviewNote({ comment, selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } });
      assert.ok(draft);
      const capture = { origin, routeTemplate: "/studio/library", view: "saved-sources", generation,
        captured: publication,
        requestFingerprint: hash(draft.body), sessionBinding: createHmac("sha256", Buffer.from(session.secret, "hex"))
          .update("dearbuild.review.capture.v1:" + hash("dearbuild.review.http.v1:" + selector + ":" + proof)).digest("hex") };
      fixture.write("capture.json", JSON.stringify({ ...capture, generation: random(16) }));
      await send("note", 403, draft.body, verified);
      fixture.write("capture.json", JSON.stringify(capture));
      await send("note", 403, draft.body + " ", verified);
      fixture.write("capture.json", JSON.stringify({ ...capture, sessionBinding: random() }));
      await send("note", 403, draft.body, verified);
      fixture.write("capture.json", JSON.stringify(capture));
      assert.equal(await db.buildReviewNote.count(), notes);
      const receipt = await send("note", 200, draft.body, verified);
      assert.ok(receipt.headers["content-type"]?.startsWith("application/json"));
      const saved = await db.buildReviewNote.findFirstOrThrow({ where: { eventId: draft.eventId } });
      assert.ok(saved.comment === comment && saved.requestFingerprint === hash(draft.body));
      assert.ok(receipt.body === JSON.stringify({ eventId: draft.eventId, recordedAt: saved.recordedAt.toISOString() }));
      assert.ok((await send("note", 200, draft.body, verified)).body === receipt.body);
      credential(await send("end", 204, body, verified), selector, "clear");
      await send("check", 403, body, verified);
      await send("note", 403, draft.body, verified);
      assert.equal(await db.buildReviewTicket.count({ where: { kind: "session" } }), 0);
      assert.equal(await db.buildReviewNote.count(), notes + 1);
      await close();
      assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildMemoryEvent.count(),
        db.buildReviewNoteAssociation.count(), db.buildReviewGuidanceConsent.count(), db.buildRoutingInbox.count(),
        db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count()]), Array(8).fill(0));
    });
  }
});
