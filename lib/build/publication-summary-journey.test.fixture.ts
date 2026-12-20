import assert from "node:assert/strict";
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { BuildForbidden, getAdminProject } from "./project-access";
import { helper, helperId, library, pageId, publicationFixture, scan } from "./publication-map.test.fixture";
import { publicationSummaryFor, type PublicationEdition, type PublicationSummary } from "./publication-summary-api";
import type { Publication } from "./release-publication";

export async function publicationHistory(t: TestContext, bin: string) {
  const { admin, db, sql, session, request, ambient, blocked, run, now, publish, setup, close } = await publicationFixture(t, bin);
  const { retainPublicationMap, loadPublicationMap, summarizePublicationMaps } = await import("./publication-map");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { activeOwnerSession } = await import("./review-note-history");
  const { checkOperator } = await import("./store");

  sql("-c", "SET ROLE fixture_owner", "-f", "prisma/migrations/20261220090000_dearbuild_publication_map/migration.sql");
  run(`GRANT USAGE ON SCHEMA publication_history TO estio_review_app;
    GRANT SELECT, INSERT ON publication_history.observation TO estio_review_app;
    CREATE POLICY reader ON publication_history.observation FOR SELECT TO estio_review_app USING (true);
    CREATE POLICY writer ON publication_history.observation FOR INSERT TO estio_review_app WITH CHECK (true)`);

  const bytes = randomBytes(32);
  const keys = { active: { id: "private-history-key", key: createSecretKey(bytes) }, verifyOnly: [] };
  async function save(current: Publication, previous: Publication, version: number) {
    await publish(current, previous);
    const id = randomUUID();
    const saved = await retainPublicationMap(admin, keys, id, current, scan(version));
    assert.ok(saved);
    return { id, observedAt: saved.observedAt };
  }

  const bootstrap: Publication = { slot: "green", revision: "f".repeat(40), buildId: "private-bootstrap",
    fingerprint: "0".repeat(64), at: now() };
  const original = await setup(1, "Add source");
  assert.ok(original);
  // One shared page has an independent confirmed feature in each edition.
  const other = "feature-" + randomUUID();
  run(`UPDATE "BuildNode" SET spec = spec || '{"app":"estio"}' WHERE id = '${original.id}';
    INSERT INTO "BuildNode" ("projectId", id, revision, spec, "updatedAt")
    SELECT "projectId", '${other}', revision, spec || '{"app":"substo","name":"Browse library"}', now()
    FROM "BuildNode" WHERE id = '${original.id}'`);
  const link = (id: string) => run(`INSERT INTO "BuildEdge" ("projectId", id, "fromId", "toId", kind, evidence)
    SELECT "projectId", 'private-edge-${id}', id, '${id}', 'contains',
      jsonb_build_object('source','Owner described feature','coverage','confirmed',
        'revision',id || ':' || revision || ':' || (spec->>'sourceRevision'))
    FROM "BuildNode" WHERE id = '${pageId}'`);
  link(other);
  const blue: Publication = { slot: "blue", revision: scan(1).head, buildId: "private-blue",
    fingerprint: "1".repeat(64), at: now() };
  const first = await save(blue, bootstrap, 1);

  run(`DELETE FROM "BuildEdge" WHERE kind = 'contains'`);
  await setup(2);
  run(`GRANT UPDATE ON "BuildNode" TO estio_review_app;
    GRANT INSERT, UPDATE ON "BuildControl" TO estio_review_app`);
  const renamed = await confirmProductIdentity(new Request("https://estio.co/dearbuild", { method: "POST",
    headers: { host: "estio.co", origin: "https://estio.co" } }), {
    action: "confirm-feature", id: original.id, revision: 1, app: "estio", primaryArea: "Studio",
    name: "Import video", aliases: ["Private alias"], priorKeys: [],
  }, admin);
  assert.deepEqual(renamed, { id: original.id, revision: 2 });
  run(`REVOKE UPDATE ON "BuildNode" FROM estio_review_app;
    REVOKE INSERT, UPDATE ON "BuildControl" FROM estio_review_app`);
  link(original.id);
  link(other);
  const green: Publication = { slot: "green", revision: scan(2).head, buildId: "private-green",
    fingerprint: "2".repeat(64), at: now() };
  const second = await save(green, blue, 2);
  await setup(1);
  const rollback = await save({ ...blue, at: now() }, green, 1);
  await close();
  delete process.env.BUILD_INVENTORY_EVIDENCE;
  run(`REVOKE SELECT ON "BuildNode", "BuildEdge", "BuildControl" FROM estio_review_app;
    REVOKE INSERT ON publication_history.observation FROM estio_review_app`);
  assert.equal(run("SELECT count(*) FROM publication_history.observation"), "3");

  // Hash all rows, including the immutable bodies and seals, without printing private evidence on failure.
  const tables = ['"BuildNode"', '"BuildEdge"', '"BuildControl"', '"BuildJob"', '"BuildTalk"', '"BuildMemoryEvent"',
    "publication_history.observation", "review_admission.gate"];
  const state = () => run("SELECT " + tables.map(table =>
    `(SELECT md5(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r))::text) FROM ${table} r)`).join(","));
  const absent = randomUUID();
  const privateValues = [first.id, second.id, rollback.id, absent, original.id, original.edgeId, other, library, helper,
    pageId, helperId, keys.active.id, bytes.toString("hex"), bytes.toString("base64"), admin.internalUserId,
    admin.clerkUserId, session.sessionId, admin.project.projectId, "estio-repository", "github.com/substo/estio"];
  function checkPublic(text: string) {
    assert.ok(!privateValues.some(value => text.includes(value)), "Private identifier, key or path disclosed");
    assert.ok(!/dearbuild-v1|private-|private purpose|private alias|sourceRevision|[a-f0-9]{24}/i.test(text),
      "Private record or source evidence disclosed");
  }

  const pairs = { original: [first.id, second.id], rollback: [second.id, rollback.id], missing: [absent, second.id] };
  // Bind once per Product reader. The summary deliberately cannot tell a missing handle from failed authority.
  async function connect() {
    const initial = await activeOwnerSession();
    const issued = await getAdminProject();
    assert.ok(issued && issued.clerkUserId === initial.userId);
    const actor = issued;

    async function authorize() {
      const fresh = await getAdminProject();
      if (!fresh || fresh.project !== actor.project || fresh.internalUserId !== actor.internalUserId ||
          fresh.clerkUserId !== actor.clerkUserId) throw new BuildForbidden();
      await checkOperator(db, actor, "before");
      const current = await activeOwnerSession();
      if (current.userId !== initial.userId || current.sessionId !== initial.sessionId) throw new BuildForbidden();
    }

    return async function read(edition: PublicationEdition, pair: keyof typeof pairs = "original",
      afterSummary?: (status: PublicationSummary["status"]) => Promise<void>) {
      try {
        await authorize();
        const [earlier, later] = pairs[pair];
        const before = await loadPublicationMap(actor, keys, earlier);
        const after = await loadPublicationMap(actor, keys, later);
        const value = await summarizePublicationMaps(actor, before, after, edition);
        assert.ok(value);
        await afterSummary?.(value.status);
        await authorize();
        checkPublic(JSON.stringify(value));
        publicationSummaryFor(edition).parse(value);
        return { kind: "summary", value } as const;
      } catch (error) {
        if (error instanceof BuildForbidden) return { kind: "denied" } as const;
        throw error;
      }
    };
  }

  const history = { pairs, keyId: keys.active.id, key: bytes.toString("hex") };
  return { connect, checkPublic, state, session, blocked, run, request, ambient, history,
    times: [first.observedAt, second.observedAt, rollback.observedAt] };
}
