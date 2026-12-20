import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { endpoint, origin } from "../../lib/build/review-authority.test.fixture";
import { isLibraryReviewEventId } from "../../lib/build/review-note";
import { browserFixture, button, sends } from "./browser.fixture";
import { blue, reportHeader } from "./server.fixture";

test("one reported Library selection survives reply loss, Saved comments and explicit Product filing", {
  timeout: 110_000,
}, async t => {
  const f = await browserFixture(t);
  const { db, hooks, wire, responses } = f;
  const draft = await f.edit();
  const { tab, comment, goal, selection } = draft;
  assert.equal(wire.length, 0);
  assert.equal(await db.buildReviewNote.count(), 0);
  hooks.drop = true;
  await draft.save();
  const retry = button(tab, "Try again");
  await retry.waitFor();
  assert.equal(sends(tab), 1);
  assert.equal(await tab.getByText("Comment saved.").count(), 0);
  const saved = await db.buildReviewNote.findFirstOrThrow();
  const { eventId } = saved;
  const recordedAt = saved.recordedAt.toISOString();
  assert.ok(isLibraryReviewEventId(eventId));
  const { bytes, headers } = wire[0];
  assert.deepEqual(JSON.parse(bytes.toString()), { eventId, comment, goal, selection });
  assert.match(headers[reportHeader], /^library-save-v1:[0-9a-f]{64}$/);
  const { key, version, position, routeTemplate, viewportClass } = selection.placement;
  assert.partialDeepStrictEqual(saved, {
    reviewerId: "private-admin", comment, goal, selectionSource: "reviewer-reported", kind: selection.kind,
    routeTemplate, viewportClass, placementKey: key, placementVersion: version,
    pointX: Math.round(position.x * 1000), pointY: Math.round(position.y * 1000),
    releaseRevision: blue.revision, buildId: blue.buildId, sourceFingerprint: blue.fingerprint,
  });
  assert.equal(await db.buildReviewNoteAssociation.count(), 0);

  // A single logical Save can reach the TLS listener more than once.
  const deliveries = wire.length, checks = f.checks.length;
  hooks.drop = false;
  await retry.press("Enter");
  await tab.getByText("Comment saved.").waitFor();
  assert.equal(sends(tab), 2);
  assert.equal(f.checks.length, checks + 1);
  assert.equal(wire.length, deliveries + 1);
  assert.equal(responses.length, wire.length);
  assert.ok(wire.every(copy => copy.bytes.equals(bytes) && copy.headers[reportHeader] === headers[reportHeader]));
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { eventId, recordedAt });
  }
  const ended = tab.waitForResponse(r => r.url() === endpoint && r.request().headers()["x-dearbuild-review-action"] === "end");
  await button(tab, "Done").press("Enter");
  assert.equal((await ended).status(), 204);
  await tab.context().browser()!.close();
  assert.equal(await db.buildReviewTicket.count(), 0);
  assert.equal(await db.buildControl.count(), 0);
  assert.deepEqual(await db.buildReviewNote.findMany(), [saved]);
  assert.equal(await db.buildReviewNoteAssociation.count(), 0);

  // The capture login cannot file. Start a fresh Workspace with the existing
  // serving login on this socket. No browser storage or Review proof crosses over.
  const detail = { eventId, recordedAt, comment, goal, selection, selectionSource: "reviewer-reported",
    origin, edition: "estio", environment: "production", release: { revision: blue.revision, buildId: blue.buildId } };
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.DEARBUILD_REVIEW_ENABLED;
  const owner = spawnSync(process.execPath, ["--v8-pool-size=2", "--import", "tsx", "--test-reporter=tap",
    "tests/dearbuild-capture/reported-owner.fixture.ts"], {
    env, input: JSON.stringify({ dir: f.dir, detail }), encoding: "utf8", timeout: 65_000,
  });
  assert.ifError(owner.error);
  assert.equal(owner.status, 0, owner.stdout + owner.stderr);
  assert.match(owner.stdout, /^# pass 1$/m);
  assert.deepEqual(await db.buildReviewNote.findMany(), [saved]);
  const filings = await db.buildReviewNoteAssociation.findMany();
  assert.equal(filings.length, 1);
  assert.partialDeepStrictEqual(filings[0], { eventId, authorId: saved.reviewerId, revision: 1, disposition: "idea" });
});
