import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { savedImportNotificationScope } from "../../lib/notifications/targets";

test("Library and bell read scoped direct and channel results through Prisma", async () => {
  const url = process.env.STUDIO_TEST_DATABASE_URL;
  assert.ok(url);
  const db = new PrismaClient({ datasourceUrl: url });
  mock.module("server-only", {});
  mock.module("@/lib/db", { defaultExport: db });
  mock.module("@/lib/notifications/feature-flags", { namedExports: { getNotificationFeatureFlags: () => ({ notificationSse: false }) } });
  mock.module("@/lib/realtime/notification-events", { namedExports: { publishNotificationRealtimeEvent: () => assert.fail("Unexpected realtime event") } });

  try {
    const { importRecordVisible, importResultsQuery, listLibraryImportResults, listImportReviewEntries } = await import("../../lib/studio/import-results");
    const { deliverImportNotifications } = await import("../../lib/studio/import-notifications");
    const app = "substo";
    const member = "phase4-result-member";
    const direct = { locationId: "phase4-source-fixture", app, userId: "source-owner" };
    const channel = { locationId: "phase4-external-fixture", app, userId: "external-owner" };

    for (const [reader, title, videoId, added, confirmed] of [
      [direct, "Stored instructions", null, 1, 0],
      [channel, null, "channel000A", 2, 0],
    ] as const) {
      const [record] = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM studio.studio_records WHERE location_id=${reader.locationId}
          AND (title=${title}::text OR studio.studio_video_id_of(source_url)=${videoId}::text)`;
      assert.ok(record);
      const teammate = { ...reader, userId: member };
      const [result] = await listLibraryImportResults(reader, record.id);
      assert.equal(result.taught.added, added);
      assert.equal(result.taught.confirmed, confirmed);
      assert.equal(Boolean(result.bindingId), reader === channel);
      assert.deepEqual(await listLibraryImportResults(teammate, record.id), [result]);
      assert.deepEqual(await listLibraryImportResults({ ...teammate, locationId: "phase4-external-other" }, record.id), []);
      assert.deepEqual(await listLibraryImportResults({ ...teammate, app: "estio" }, record.id), []);

      const scope = { subjectId: result.subjectId, bindingId: result.bindingId ?? undefined, jobIds: result.jobIds };
      assert.equal((await listImportReviewEntries(teammate, record.id, scope, true)).length, added);
      assert.deepEqual(await listImportReviewEntries(teammate, record.id, scope, false), []);
      await db.$executeRaw`UPDATE studio.studio_knowledge_subject_sources SET visibility='restricted'
        WHERE (location_id,subject_id)=(${reader.locationId},${result.subjectId}::uuid)
          AND (id=${result.bindingId}::uuid OR library_record_id=${record.id}::uuid)`;
      assert.deepEqual(await listLibraryImportResults(teammate, record.id), []);
      assert.deepEqual(await listImportReviewEntries(teammate, record.id, scope, true), []);
      assert.deepEqual(await listLibraryImportResults(reader, record.id), [result]);
      await db.$executeRaw`UPDATE studio.studio_knowledge_subject_sources SET visibility='location'
        WHERE (location_id,subject_id)=(${reader.locationId},${result.subjectId}::uuid)
          AND (id=${result.bindingId}::uuid OR library_record_id=${record.id}::uuid)`;

      const [jobId] = result.jobIds;
      await deliverImportNotifications({ jobId });
      await deliverImportNotifications({ locationId: reader.locationId, recordId: record.id });
      const notices = (await db.userNotification.findMany({ where: {
        locationId: reader.locationId, type: "studio_library_import", payload: { path: ["recordId"], equals: record.id },
      }, include: { deliveries: true } })).filter(notice => savedImportNotificationScope(notice));
      assert.equal(notices.length, result.jobIds.length);
      for (const notice of notices) {
        assert.match(notice.body ?? "", /Added 1/);
        assert.equal(notice.deliveries[0]?.status, "delivered");
        const saved = savedImportNotificationScope(notice);
        assert.ok(saved);
        const rows = await db.$queryRaw<typeof result[]>(importResultsQuery(reader, saved.recordId, saved));
        assert.equal(rows[0]?.taught.added, 1);
        assert.equal(rows[0]?.bindingId, result.bindingId);
      }

      await db.$executeRaw`UPDATE studio.studio_records SET payload=payload||'{"visibility":"private"}'::jsonb
        WHERE (location_id,id)=(${reader.locationId},${record.id}::uuid)`;
      assert.deepEqual(await db.$queryRaw(importRecordVisible(teammate, record.id)), [{ visible: false }]);
      assert.deepEqual(await listLibraryImportResults(teammate, record.id), []);
      assert.deepEqual(await listImportReviewEntries(teammate, record.id, scope, true), []);
    }
  } finally {
    await db.$disconnect();
  }
});
