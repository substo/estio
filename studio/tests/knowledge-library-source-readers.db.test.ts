import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../lib/studio/db";
import type { StudioAccess } from "../../lib/studio/access";

const url = process.env.STUDIO_TEST_DATABASE_URL;
assert.ok(url && new URL(url).searchParams.get("host")?.includes("estio-studio-test."), "Run through the disposable Studio AI routing suite.");

test("the Library, subject Sources and subject count read the same active video link", async () => {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const locationId = "library-unlink-readers";
  const userId = "library-unlink-readers-owner";
  const access: StudioAccess = { app: "substo", role: "ADMIN", userId, locationId, locationName: "Unlink readers" };
  mock.module("server-only", {});
  mock.module(new URL("../../lib/studio/access.ts", import.meta.url).href, { namedExports: { getStudioAccess: async () => access } });
  mock.module(new URL("../../lib/studio/paid-workspace.ts", import.meta.url).href, { namedExports: {
    requireOwnStudioCommandLocation: async () => access,
  } });
  const rollback = new Error("Discard the synthetic video.");
  try {
    await assert.rejects(prisma.$transaction(async tx => {
      const studioDb = createStudioDb(tx);
      mock.module(new URL("../../lib/db.ts", import.meta.url).href, { defaultExport: tx });
      mock.module(new URL("../../lib/studio/studio-db.ts", import.meta.url).href, { namedExports: { studioDb } });
      const { confirmVideoDestination, listVideoDestinations, unlinkVideoDestination } = await import("../../lib/studio/video-destinations");
      const { listSubjectSources } = await import("../../lib/studio/knowledge-subject-sources");
      const { listSubjects } = await import("../../lib/studio/knowledge-base");
      const { listLibraryImportResults } = await import("../../lib/studio/import-results");

      await tx.$executeRaw`SELECT studio.studio_create_substo_location(${locationId},'Reader fixture',${userId})`;
      const { topicId: subject } = await studioDb.call<{ topicId: string }>("studio_create_knowledge_subject", {
        p_location: locationId, p_app: access.app, p_user: userId, p_request: randomUUID(),
        p_name: "Video subject", p_template: "blank", p_lenses: [],
      });
      const record = randomUUID();
      await tx.$executeRaw`SELECT studio.studio_save_record(${locationId},${record}::uuid,'reference',
        'Synthetic video','{"url":"https://youtu.be/fixture0003","format":"video"}',0,${userId})`;
      await tx.$executeRaw`SELECT studio.studio_knowledge_ensure_source(${locationId},${subject}::uuid,'library_item',
        'Synthetic video','{}',NULL,${record}::uuid)`;
      await tx.$executeRaw`INSERT INTO studio.studio_knowledge_imports(location_id,app,actor,record_id,subject_id)
        VALUES(${locationId},${access.app},${userId},${record}::uuid,${subject}::uuid)`;

      const readCounts = async () => Promise.all([
        listVideoDestinations(access, record).then(rows => rows.length),
        listSubjectSources(locationId, subject).then(rows => rows.length),
        listSubjects(locationId).then(rows => rows?.find(row => row.id === subject)?.sourceCount),
      ]);
      assert.deepEqual(await readCounts(), [0, 0, 0], "A legacy registration has no active video link.");
      const confirm = (requestId: string) => confirmVideoDestination(locationId, record, {
        requestId, mode: "auto", choice: { kind: "existing", id: subject, expectedPath: "Video subject" },
      });
      const requestId = randomUUID();
      const confirmation = await confirm(requestId);
      assert.deepEqual(await readCounts(), [1, 1, 1], "An explicit destination is visible while waiting for evidence.");
      // The old Library command revoked the direct destination without detaching the legacy registration.
      await tx.$executeRaw`UPDATE studio.studio_knowledge_imports SET revoked_at=clock_timestamp()
        WHERE (location_id,id)=(${locationId},${confirmation.bindingId}::uuid)`;
      const [oldRegistration] = await tx.$queryRaw<{ enabled: boolean; detached_at: Date | null }[]>`
        SELECT enabled,detached_at FROM studio.studio_knowledge_subject_sources
        WHERE (location_id,subject_id,library_record_id)=(${locationId},${subject}::uuid,${record}::uuid)`;
      assert.deepEqual(oldRegistration, { enabled: true, detached_at: null });
      assert.deepEqual(await readCounts(), [0, 0, 0], "The old revoked link is absent even with an enabled registration.");
      assert.deepEqual(await listLibraryImportResults(access, record), [], "A legacy registration has no active result.");
      await assert.rejects(confirm(requestId), /This destination was unlinked/);
      assert.deepEqual(await readCounts(), [0, 0, 0]);
      const freshId = randomUUID();
      await confirm(freshId);
      assert.deepEqual(await readCounts(), [1, 1, 1]);
      await tx.$executeRawUnsafe("SAVEPOINT old_unlink");
      await assert.rejects(unlinkVideoDestination(locationId, record, confirmation.bindingId, requestId), /This link changed/);
      await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT old_unlink");
      assert.deepEqual(await readCounts(), [1, 1, 1], "A stale unlink leaves the fresh confirmation intact.");
      await unlinkVideoDestination(locationId, record, confirmation.bindingId, freshId);
      assert.deepEqual(await readCounts(), [0, 0, 0]);
      throw rollback;
    }, { timeout: 20_000 }), error => error === rollback);
  } finally { await prisma.$disconnect(); }
});
