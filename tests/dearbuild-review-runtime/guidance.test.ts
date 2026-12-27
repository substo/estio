import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { associationPath, guidancePath, sharePath } from "../../lib/auth/host-routing-policy";
import { approvalGate } from "../../lib/build/review-guidance-admission.test.fixture";
import { guidanceFailure, pendingFor, reviewPreviewFor, reviewResultFor, sharePreviewFor, shareResultFor } from "../../lib/build/review-guidance-api";
import { guidanceReviewFixture } from "../../lib/build/review-guidance.test.fixture";
import { reviewNoteDetail } from "../../lib/build/review-history-api";
import { associationReviewFor } from "../../lib/build/review-note-association-api";
import { client, privateRuntime, type Headers } from "./owner-client.fixture";
import { build, publishedAt, startNext } from "./runtime.fixture";

const paths = [guidancePath, sharePath];
const spoof = { "x-forwarded-port": "443" };
const origin = "https://estio.co";

function privateJson(reply: { status: number; body: string; cache?: string }, status: 200 | 400 | 404) {
  assert.equal(reply.status, status);
  assert.equal(reply.cache, "private, no-store");
  const data: unknown = JSON.parse(reply.body);
  if (status !== 200) guidanceFailure(status).parse(data);
  return data;
}

test("guidance through loopback TLS and stock Next", async t => {
  const bin = privateRuntime();
  const fixture = build(t, "guidance");
  const seed = await guidanceReviewFixture(t, bin);
  // Both identities pass registration. Only the original owner may read the note.
  seed.sql("-c", `INSERT INTO access_request(realm,email,subject,state)
    VALUES ('estio','other@example.invalid','second','active');
    GRANT SELECT (realm, subject, state) ON access_request TO serving`);
  const gate = await approvalGate(t, seed);
  await gate.install();
  const { eventId, feedback, decision, db, url } = seed;
  const revision = await seed.fileUnder(seed.add);
  const pending = { action: "pending", eventId };
  const proposal = { action: "review", eventId, classificationRevision: revision, feedback, decision };
  const preview = await seed.send(proposal);
  assert.ok(preview?.status === "review");
  const saved = await seed.send({ action: "confirm", consent: "share-with-project",
    reviewed: preview.reviewed, reviewRef: preview.reviewRef });
  assert.equal(saved?.status, "saved");
  fixture.write("original.key", seed.sharing.originals.active.key.export());

  for (const slot of [3001, 3002] as const) {
    fixture.selectSlot(slot);
    const env = { ...fixture.env, PORT: String(slot), PROCESS_ROLE: "web", ESTIO_WEB_REVISION: process.env.REVIEW_TREE,
      DEARBUILD_REVIEW_ENVIRONMENT: "production", DEARBUILD_OWNER_MEMORY_ENABLED: "1",
      DEARBUILD_ASSOCIATION_REVIEW_KEY: process.env.DEARBUILD_ASSOCIATION_REVIEW_KEY,
      DATABASE_URL: url.replace("fixture@", "serving@"), DIRECT_URL: url.replace("fixture@", "serving@") };

    await t.test(slot + " disabled application exports require authority and leave the body unread", async t => {
      // Like the filing probe, match Next's normalized rewrite origin to its listener name.
      await startNext(t, fixture, slot, env, "localhost");
      const before = await client(t, fixture, slot, true);
      const send = await client(t, fixture, slot);
      for (const path of paths) {
        assert.equal((await before(path, "invalid")).status, 403);
        privateJson(await before(path, "invalid", spoof), 404);
        privateJson(await send(path, "invalid"), 404);
        privateJson(await send(path, "invalid", { "x-forwarded-port": ["80", "8443"], "x-forwarded-host": "fake",
          "x-forwarded-proto": "http", "x-forwarded-for": "192.0.2.1" }), 404);
        privateJson(await send(path, "invalid", { "user-agent": "identical" }), 404);
        for (const agent of ["anonymous", "acting", "redirect", "changed"]) {
          assert.equal((await send(path, "invalid", { "user-agent": agent })).status, 403);
        }
      }
      const filing = privateJson(await send(associationPath, { action: "review", eventId }), 200);
      assert.equal(associationReviewFor(eventId, revision).parse(filing)?.current?.revision, revision);
      const note = privateJson(await send("/api/build/product-memory", { action: "read-review-note", eventId }), 200);
      assert.equal(reviewNoteDetail.parse(note)?.eventId, eventId);
    });

    await t.test(slot + " explicit fixture dependencies admit pending and both previews only on their own path", async t => {
      const ticket = await gate.close();
      const read = (file: string) => readFileSync(join(fixture.cwd, ".next", file));
      const digest = createHash("sha256");
      for (const path of paths) digest.update(read("server/app" + path + "/route.js"));
      const published = { revision: env.ESTIO_WEB_REVISION, buildId: read("BUILD_ID").toString().trim(),
        fingerprint: digest.digest("hex"), slot: slot === 3001 ? "blue" : "green", at: publishedAt };
      const link = join(fixture.cwd, "../estio-app");
      rmSync(link, { force: true });
      symlinkSync(fixture.cwd, link);
      fixture.write("../.deploy-state/current-release.json", JSON.stringify({ ...published, token: randomUUID(),
        previous: { ...published, slot: slot === 3001 ? "green" : "blue", token: randomUUID() } }));
      fixture.write(".next/estio-source.sha256", published.fingerprint + "\n");
      fixture.write(".next/estio-published", published.revision + "\n");
      await startNext(t, fixture, slot, { ...env, GUIDANCE_FIXTURE_SOCKET: seed.dir }, "localhost");
      const send = await client(t, fixture, slot);
      assert.equal((await send(guidancePath, pending)).status, 403);
      const evidence = JSON.stringify({ published, uncached: published, marker: published.revision, activePort: slot });
      await gate.operator.$executeRaw`SELECT review_admission.open_gate(${ticket}::uuid, ${evidence})`;
      const page = pendingFor(eventId, revision).parse(privateJson(await send(guidancePath, pending), 200));
      assert.ok(page && page.proposals.length === 1);
      const item = page.proposals[0];
      const review = reviewPreviewFor(item, "accept", "  Keep human notes. 📝\r\n");
      assert.ok(reviewResultFor(review, item).parse(privateJson(await send(guidancePath, review), 200)));
      const share = sharePreviewFor(page, feedback, decision);
      assert.ok(shareResultFor(share, page).parse(privateJson(await send(sharePath, share), 200)));
      privateJson(await send(guidancePath, share), 400);
      privateJson(await send(sharePath, pending), 400);
      privateJson(await send(sharePath, review), 400);
      for (const [path, input] of [[guidancePath, pending], [sharePath, share]] as const) {
        assert.equal(privateJson(await send(path, input, { "user-agent": "second" }), 200), null);
        privateJson(await send(path, "{"), 400);
        for (const patch of [{ origin: "https://substo.com" }, { origin: [origin, origin] },
          { "sec-fetch-site": "cross-site" }, { "sec-fetch-mode": "navigate" }, { forwarded: "host=estio.co" },
          { "x_forwarded_port": "443" }, { "x-original-url": path }, { "x-http-method-override": "GET" },
          { authorization: "fixture" }, { "x-actor-id": "other" }, { via: "1.1 fixture" },
          { host: "ESTIO.CO" }, { host: "estio.co:443" }] as Headers[]) {
          assert.equal((await send(path, input, { ...spoof, ...patch })).status, 403, Object.keys(patch)[0]);
        }
        assert.equal((await send(path, input, spoof, "POST", "other.invalid")).status, 403);
        for (const method of ["GET", "PUT"]) assert.equal((await send(path, input, spoof, method)).status, 403);
        for (const alias of [path + "?", path + "?_rsc=x", path + "?q=1", path + "/child", path + "-extra",
          path + "%ZZ", path.toUpperCase(), path.replace("i", "%69"), path.replace("/build", "%2Fbuild"),
          "/other/.." + path, path.replace("/api/build", "/alias"), origin + path]) {
          const { status } = await send(alias, input, spoof);
          assert.ok([400, 403, 404].includes(status), alias + " " + status);
        }
        for (const alias of [path + "/", path.replace("/build", "//build")]) {
          assert.equal((await send(alias, input, spoof)).status, 308);
        }
      }
      assert.equal(await db.buildReviewGuidanceConsent.count(), 1);
      assert.equal(await db.buildReviewGuidanceReview.count(), 0);
      assert.equal(await db.buildReviewNoteAssociation.count(), 1);
    });
  }
});
