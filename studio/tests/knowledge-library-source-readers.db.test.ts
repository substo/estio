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
      await unlinkVideoDestination(locationId, record, confirmation.bindingId);
      assert.deepEqual(await readCounts(), [0, 0, 0]);
      assert.deepEqual(await confirm(requestId), confirmation);
      assert.deepEqual(await readCounts(), [0, 0, 0], "An old confirmation does not turn a revoked path back on.");
      await confirm(randomUUID());
      assert.deepEqual(await readCounts(), [1, 1, 1]);
      throw rollback;
    }, { timeout: 20_000 }), error => error === rollback);
  } finally { await prisma.$disconnect(); }
});
