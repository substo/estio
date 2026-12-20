import assert from "node:assert/strict";
import test from "node:test";
import { briefingLimits } from "@/lib/build/briefing-query";
import { nodeSpec } from "@/lib/build/contract";
import { first, seedLibraryDecisions, selection } from "@/lib/build/new-conversation.test.fixture";
import { ownerMemoryPage } from "@/lib/build/product-memory-api";
import { scanSources } from "@/lib/build/scanner";
import { preview } from "@/lib/build/test-fixtures/briefing-preview.test.fixture";
import { libraryFeedback, libraryRules } from "@/lib/build/test-fixtures/library-history.test.data";
import { overviewFixture } from "@/lib/build/test-fixtures/owner-overview.test.fixture";
import { buildTestAdmin, buildTestDatabase } from "@/lib/build/test-postgres";

// The isolated runner supplies these two fixed inputs from 6c601eb0.
const { PrismaClient: Legacy } = require("../../legacy-client") as typeof import("@prisma/client");
const { nodeSpec: legacyNode } = require("../../lib/build/prior-reader") as typeof import("@/lib/build/contract");

test("Library owner readers before and after a full restore", async t => {
  const fixture = await buildTestDatabase(t, process.env.DEARBUILD_TEST_PG_BIN!);
  const { db, sql, pg, socket, dir, url } = fixture;
  fixture.installAdmission();
  fixture.installGuidanceAdmission();
  sql("-f", "prisma/migrations/20261220070000_dearbuild_guidance_evidence/migration.sql",
    "-f", "prisma/migrations/20261220080000_dearbuild_guidance_share/migration.sql");
  const { admin } = await buildTestAdmin(t, fixture, "private-owner");
  const { snapshot, reconcile } = await import("@/lib/build/store");
  const { confirmProductIdentity, newProcessId } = await import("@/lib/build/product-identity-store");
  const { readProductLink } = await import("@/lib/build/product-links.server");
  const { readOwnerMemory } = await import("@/lib/build/product-memory-store");
  const { read: overview } = await overviewFixture(t);
  const scan = scanSources("b".repeat(40), ["app/(main)/studio/(tenant)/library/page.tsx"], () => "export default null");
  await reconcile(admin.project, scan);
  const { state } = await seedLibraryDecisions(db);
  const operation = newProcessId();
  await confirmProductIdentity(new Request("https://estio.co/api/build", {
    method: "POST", headers: { host: "estio.co", origin: "https://estio.co" },
  }), { action: "assign-process", id: operation, revision: 0, name: "Refresh captions", purpose: "Refresh subtitle timings",
    primaryArea: "Studio", app: "estio", aliases: ["Ingest captions"], priorKeys: ["process:ingest"] });

  const before = await state();
  const { id, revision } = selection;
  const [events, nodes] = before;
  assert.equal(events.length, 9);
  assert.equal(nodes.length, 3);
  assert.equal(await db.buildJob.count() + await db.buildTalk.count(), 0);

  for (const phase of ["original", "restored"]) {
    if (phase === "restored") {
      const dump = dir + "/library.dump";
      await db.$disconnect();
      pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
      pg("psql", "-X", ...socket, "-d", "template1", "-v", "ON_ERROR_STOP=1",
        "-c", "ALTER DATABASE postgres RENAME TO before_restore");
      pg("createdb", ...socket, "postgres");
      pg("pg_restore", ...socket, "--single-transaction", "--exit-on-error", "-d", "postgres", dump);
      assert.deepEqual(await state(), before);
    }

    await t.test(phase + " · 6c601eb0 is unsupported despite reading the raw rows", async () => {
      const old = new Legacy({ datasourceUrl: url });
      try {
        assert.equal("buildMemoryEvent" in old, false);
        const rows = await old.buildNode.findMany({ orderBy: { id: "asc" }, select: { id: true, revision: true, spec: true } });
        assert.deepEqual(rows, nodes.map(({ id, revision, spec }) => ({ id, revision, spec })));
        for (const row of rows) {
          const spec = nodeSpec.parse(row.spec);
          assert.equal(legacyNode.safeParse(row.spec).success, row.id === scan.files[0].id);
          if (row.id === id) {
            assert.equal(spec.name, "Import video");
            assert.deepEqual(spec.productIdentity?.confirmations.map(c => [c.revision, c.previousName, c.aliases]),
              [[2, undefined, []], [3, "Add source", ["Add source"]]]);
          } else if (row.id === operation) {
            assert.equal(spec.kind, "process");
            assert.deepEqual(spec.productIdentity?.confirmations[0].priorKeys, ["process:ingest"]);
          } else assert.equal(spec.kind, "page");
          if (spec.productIdentity) assert.equal(spec.productIdentity.confirmations[0].actorId, "private-owner");
        }
      } finally { await old.$disconnect(); }
    });

    await t.test(phase + " · workspace protects identity and resolves the original subjects", async () => {
      const view = await snapshot(admin.project);
      assert.doesNotMatch(JSON.stringify(view), /productIdentity|confirmations|actorId|private-owner|previousName|aliases|priorKeys|Add source|Ingest captions|process:ingest/i);
      for (const [key, name, kind, version, alias] of [
        [id, "Import video", "feature", revision, "Add source"],
        [operation, "Refresh captions", "process", 1, "Ingest captions"],
      ] as const) {
        const node = view.nodes.find(n => n.id === key);
        assert.partialDeepStrictEqual(node, { revision: version, spec: { name, kind, primaryArea: "Studio" } });
        assert.deepEqual(await readProductLink(admin, { alias }), { kind: "subject", id: key, primaryArea: "Studio" });
      }
      assert.deepEqual(await readProductLink(admin, { app: "estio", alias: "Ingest captions" }),
        { kind: "subject", id: operation, primaryArea: "Studio" });
      assert.deepEqual(await readProductLink(admin, { app: "substo", alias: "Ingest captions" }), { kind: "unknown" });
      assert.deepEqual(await state(), before);
    });

    for (const app of ["estio", "substo"] as const) {
      await t.test(phase + " · " + app + " history, overview and both previews agree", async () => {
        const target = { ...selection, app };
        const scope = { app, subjectId: id };
        const estio = app === "estio";
        const decision = { recordId: app + "-duplicate", revision: estio ? 4 : 2 };
        const feedback = { recordId: app + "-feedback", revision: 1 };
        const rule = { kind: "decision", text: estio ? libraryRules.current : libraryRules.substo,
          reason: estio ? "Keep human notes intact." : "First decision" };
        const query = { ...scope, nodeRevision: revision, kind: "feature" } as const;
        const history = ownerMemoryPage.parse(await readOwnerMemory(query, admin));
        assert.deepEqual(history.target, query);
        assert.equal(history.nextPosition, null);
        assert.equal(history.items.length, estio ? 6 : 3);
        assert.partialDeepStrictEqual(history.items[0], { ...feedback, kind: "feedback",
          text: estio ? libraryFeedback.text : "Keep repeated imports separate." });
        const current = history.items.filter(item => item.current);
        assert.equal(current.length, 1);
        assert.partialDeepStrictEqual(current[0], { ...decision, ...rule, feedback, status: "accepted" });
        if (estio) {
          assert.partialDeepStrictEqual(history.items[2], { current: false, revision: 2, text: libraryRules.previous });
          assert.partialDeepStrictEqual(history.items.at(-1), { status: "draft", revision: 5, text: libraryRules.proposed });
        }
        const expected = {
          subject: { ...target, name: "Import video", kind: "feature", scope: "both" },
          scopes: [{ app, omitted: 0, accepted: [{ ...rule, citation: { ...scope, ...decision },
            feedbackCitation: { ...scope, ...feedback } }] }, { app: "both", accepted: [], omitted: 0 }],
          release: { status: "unknown" },
        };
        assert.deepEqual(await overview(target), { ...expected, status: "found",
          openWork: { status: "unknown", proposals: [], tasks: [] } });
        const guidance = { ...expected, reason: null, incomplete: true, limits: briefingLimits,
          openWork: { status: "unknown", reason: null, items: [] } };
        assert.deepEqual(await preview({ ...first, app, selection: target }), { ...guidance, status: "found", match: "explicit" });
        assert.deepEqual(await preview({ ...first, app }), { ...guidance, status: "advisory", match: "advisory" });
        assert.deepEqual(await state(), before);
      });
    }
  }
});
