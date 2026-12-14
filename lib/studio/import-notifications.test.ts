import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { ImportResult } from "./import-knowledge-policy";

const recordId = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const subjectId = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
const bodyId = "72627b67-3bb2-4298-ba88-4ef41ca25c42";
const slideId = "72627b67-3bb2-4298-ba88-4ef41ca25c43";
const bindingId = "72627b67-3bb2-4298-ba88-4ef41ca25c44";

test("the bell reads current decisions at delivery and uses exact direct and scheduled results", async () => {
  let deferred = true;
  let visible = true;
  let member = true;
  let current: ImportResult | null = {
    subjectId, subject: "Storage", bindingId: null, jobIds: [bodyId], completed: true, active: false,
    taught: { added: 0, review: 1, updated: 0 },
  };
  let notice = {
    record_id: recordId, location_id: "active-location", app: "substo", actor: "member",
    kind: "review", ref: bodyId + ":", payload: { subjectId, bindingId: undefined as string | undefined },
  };
  const writes: unknown[][] = [];
  const delivered: Array<{ title: string; body: string; deepLinkUrl: string }> = [];
  const realtime: unknown[] = [];
  let resultReads = 0;
  let prior: Array<{ ref: string; runs: string | null }> = [];
  const tx = {
    user: { findFirst: async () => member ? { id: "db-member", timeZone: "UTC", locationRoles: [], taskReminderPreference: {} } : null },
    userNotification: { create: async ({ data }: { data: (typeof delivered)[number] }) => {
      delivered.push(data);
      return { ...data, id: "notification", createdAt: new Date() };
    } },
    $queryRaw: async (query: { strings: string[]; values?: unknown[] } | TemplateStringsArray) => {
      const sql = (Array.isArray(query) ? [...query] : (query as { strings: string[] }).strings).join(" ");
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return [notice];
      if (sql.includes("AS visible")) return [{ visible }];
      if (sql.includes("deliveredRuns")) return prior;
      assert.match(sql, /studio_import_result_runs/);
      resultReads++;
      const { values } = query as { values: unknown[] };
      assert.ok(values.includes("active-location") && values.includes("substo") && values.includes("member"));
      const jobs = values.find(Array.isArray) as string[] | undefined;
      if (notice.payload.bindingId) assert.ok(values.includes(notice.payload.bindingId));
      if (!current) return [];
      return [jobs ? { ...current, jobIds: jobs } : current];
    },
    $executeRaw: async (_query: TemplateStringsArray, ...values: unknown[]) => { writes.push(values); },
  };
  mock.module("server-only", {});
  mock.module("@/lib/db", { defaultExport: { $transaction: async (fn: (value: typeof tx) => unknown) => fn(tx) } });
  mock.module("@/lib/notifications/feature-flags", { namedExports: { getNotificationFeatureFlags: () => ({ notificationSse: true }) } });
  mock.module("@/lib/realtime/notification-events", { namedExports: { publishNotificationRealtimeEvent: (event: unknown) => { realtime.push(event); } } });
  mock.module("@/lib/tasks/reminder-schedule", { namedExports: { deferReminderFromQuietHours: (now: Date) => new Date(+now + (deferred ? 60000 : 0)) } });
  const { deliverImportNotifications } = await import("./import-notifications");

  await deliverImportNotifications({ jobId: bodyId });
  assert.equal(writes.at(-1)?.[0], null);
  assert.equal(resultReads, 0);
  assert.equal(delivered.length, 0);

  deferred = false;
  current.taught = { added: 1, review: 0, updated: 0 };
  await deliverImportNotifications();
  assert.match(delivered[0].body, /Added 1 in Storage/);
  assert.match(delivered[0].deepLinkUrl, new RegExp(`updates=applied%3A${recordId}&runs=${bodyId}$`));
  assert.equal(realtime.length, 1);

  notice = { ...notice, kind: "done", ref: bodyId + ":" + slideId };
  prior = [{ ref: bodyId + ":", runs: bodyId }];
  current = { ...current, jobIds: [bodyId, slideId], taught: { added: 0, review: 1, updated: 0 } };
  await deliverImportNotifications();
  assert.match(delivered[1].deepLinkUrl, new RegExp(`updates=source%3A${recordId}&runs=${slideId}$`));
  assert.doesNotMatch(delivered[1].deepLinkUrl, new RegExp(bodyId));

  notice = { ...notice, kind: "done", ref: "scheduled:" + slideId, payload: { subjectId, bindingId } };
  current = { ...current, bindingId, jobIds: [slideId], taught: { added: 0, review: 0, updated: 0, dismissed: 1 } };
  await deliverImportNotifications({ jobId: slideId });
  assert.match(delivered[2].body, /No accepted changes.*Skipped 1/);
  assert.equal(delivered[2].deepLinkUrl, `/studio/library/${recordId}#knowledge-import`);
  current.taught = { added: 0, review: 1, updated: 0 };
  await deliverImportNotifications({ jobId: slideId });
  assert.match(delivered[3].deepLinkUrl, new RegExp(`binding=${bindingId}&runs=${slideId}$`));

  current = null;
  await deliverImportNotifications();
  assert.equal(writes.at(-1)?.[2], "resolved");
  visible = false;
  await deliverImportNotifications();
  assert.equal(writes.at(-1)?.[2], "no_access");
  member = false;
  visible = true;
  await deliverImportNotifications();
  assert.equal(writes.at(-1)?.[2], "no_access");
  assert.equal(delivered.length, 4);
  assert.equal(realtime.length, 4);
});
