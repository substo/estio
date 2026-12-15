import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";

const url = process.env.STUDIO_TEST_DATABASE_URL;
assert.ok(url);
const db = new PrismaClient({ datasourceUrl: url });
mock.module("server-only", {});
let transactionCount = 0;
let beforeTransaction: (() => Promise<void>) | undefined;
const transactionalDb = new Proxy(db, {
  get(target, property, receiver) {
    if (property === "$transaction") return async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      transactionCount++;
      await beforeTransaction?.();
      return target.$transaction(run);
    };
    return Reflect.get(target, property, receiver);
  },
});
mock.module("@/lib/db", { defaultExport: transactionalDb });
mock.module("@/lib/notifications/feature-flags", { namedExports: { getNotificationFeatureFlags: () => ({ notificationSse: false }) } });
mock.module("@/lib/realtime/notification-events", { namedExports: { publishNotificationRealtimeEvent: () => assert.fail("Unexpected realtime event") } });

let clickAccess: { internalUserId: string; locationId: string } | null = null;
mock.module("@/lib/contacts/active-location-access", { namedExports: { getActiveContactsAccess: () => clickAccess } });
after(() => db.$disconnect());

test("later eligible devices receive a notice past more than 50 processed, disabled and deferred reports", async () => {
  const { deliverKnowledgeCliNotifications } = await import("../../lib/studio/knowledge-cli-notifications");
  await db.$queryRaw`SELECT public.test_location('cli-a', 'estio')`;
  await db.$queryRaw`SELECT public.test_member('cli-a', actor, 'admin')::text
    FROM unnest(ARRAY['processed', 'disabled', 'quiet', 'eligible']) actor`;
  await db.$executeRaw`INSERT INTO public."UserTaskReminderPreference"
    (id,"userId","inAppEnabled","quietHoursEnabled","quietHoursStartHour","quietHoursEndHour")
    SELECT id,id,id<>'estio:disabled',id='estio:quiet',0,0 FROM public."User"`;
  await db.$executeRaw`INSERT INTO studio.studio_devices (id,location_id,app,name,created_by,request_id,seen_at,report)
    SELECT ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'cli-a','estio','Fixture Mac',
      CASE WHEN n<=18 THEN 'processed' WHEN n<=36 THEN 'disabled' WHEN n<=54 THEN 'quiet' ELSE 'eligible' END,
      gen_random_uuid(),now(), '{"knowledgeCliChecks":[{"provider":"codex","version":"0.177.3","result":"admitted"}]}'::jsonb
    FROM generate_series(1,55) n`;
  await db.$executeRaw`INSERT INTO public."UserNotification" (id,"userId","locationId",type,title,"updatedAt",payload)
    SELECT id::text,'estio:processed',location_id,'studio_knowledge_cli','Processed fixture',now(),
      jsonb_build_object('key',id::text||':codex:0.177.3:admitted')
    FROM studio.studio_devices WHERE created_by='processed'`;
  transactionCount = 0;
  await deliverKnowledgeCliNotifications();
  await deliverKnowledgeCliNotifications();
  const eligible = await db.userNotification.count({ where: { userId: "estio:eligible" } });
  assert.equal(eligible, 1, "the eligible device after the first 50 must receive one notice");
  assert.equal(transactionCount, 1);
  assert.equal(await db.userNotification.count(), 19);

});

const admitted = { provider: "codex", version: "0.177.3", result: "admitted" };
const modelFailed = { ...admitted, result: "failed", model: "synthetic-model" };
const claudeFailed = { provider: "claude", version: "2.1.346", result: "failed" };
const modelAdmitted = { ...admitted, model: "another-model" };

async function device(location: string, app: string, actor: string, checks: unknown) {
  const [row] = await db.$queryRaw<{ id: string }[]>`
    INSERT INTO studio.studio_devices (location_id,app,name,created_by,request_id,seen_at,processing_enabled,report)
    VALUES (${location},${app},'Fixture Mac',${actor},gen_random_uuid(),now(),true,
      jsonb_build_object('knowledgeCliChecks', ${JSON.stringify(checks)}::jsonb, 'deviceAiRouteVersion', 1))
    RETURNING id::text`;
  return row.id;
}

async function member(location: string, actor: string, app = "estio") {
  await db.$queryRaw`SELECT public.test_location(${location},${app})`;
  await db.$queryRaw`SELECT public.test_member(${location},${actor},'admin')::text`;
  const userId = `${app}:${actor}`;
  await db.$executeRaw`INSERT INTO public."UserTaskReminderPreference" (id,"userId","quietHoursEnabled")
    VALUES (${userId},${userId},false) ON CONFLICT ("userId") DO NOTHING`;
  return userId;
}

async function selectResearchModel(location: string, model: string) {
  const payload = { aiRouting: { chain: [{ kind: "device_codex" }, { kind: "device_claude" }],
    taskDefaults: { research: { device_codex: model } } } };
  await db.$executeRaw`INSERT INTO public.settings_documents (id,scope_type,scope_id,domain,payload,updated_at)
    VALUES (${location},'LOCATION',${location},'location.ai',${JSON.stringify(payload)}::jsonb,now())
    ON CONFLICT (scope_type,scope_id,domain) DO UPDATE SET payload=EXCLUDED.payload`;
}

test("overlapping sweeps preserve owner, app, Location, content and the bell click target", { timeout: 10_000 }, async () => {
  const { deliverKnowledgeCliNotifications } = await import("../../lib/studio/knowledge-cli-notifications");
  const { markUserNotificationRead } = await import("../../lib/notifications/server");
  const userId = await member("cli-b", "owner");
  await member("cli-b", "teammate");
  await member("cli-c", "owner");
  await member("cli-other", "other-owner");
  const substoId = await member("cli-substo", "substo-owner", "substo");
  await selectResearchModel("cli-b", modelFailed.model);
  const mac = await device("cli-b", "estio", "owner", [admitted, modelFailed, claudeFailed, modelAdmitted]);
  const secondMac = await device("cli-b", "estio", "owner", [admitted, admitted]);
  const otherLocationMac = await device("cli-c", "estio", "owner", [admitted]);
  const substoMac = await device("cli-substo", "substo", "substo-owner", [claudeFailed]);
  await device("cli-other", "estio", "owner", [admitted]);
  await device("cli-b", "substo", "owner", [admitted]);
  await device("cli-b", "estio", "missing", [admitted]);
  await device("cli-b", "estio", "owner", [
    { ...admitted, version: "unsafe version" }, { ...modelFailed, model: "<unsafe>" },
    { ...admitted, result: "checking" }, { ...admitted, model: 123 },
  ]);
  await device("cli-b", "estio", "owner", { malformed: true });

  const bothSelected = Promise.withResolvers<void>();
  let sweepsAtDelivery = 0;
  beforeTransaction = async () => {
    sweepsAtDelivery++;
    if (sweepsAtDelivery === 2) {
      beforeTransaction = undefined;
      bothSelected.resolve();
    }
    await bothSelected.promise;
  };
  await Promise.all([deliverKnowledgeCliNotifications(), deliverKnowledgeCliNotifications()]);
  await deliverKnowledgeCliNotifications();
  const notices = await db.userNotification.findMany({
    where: { locationId: { in: ["cli-b", "cli-c", "cli-other", "cli-substo"] } },
    include: { deliveries: true },
  });
  const expected = [
    [mac, "cli-b", userId, admitted],
    [mac, "cli-b", userId, modelFailed],
    [mac, "cli-b", userId, claudeFailed],
    [mac, "cli-b", userId, modelAdmitted],
    [secondMac, "cli-b", userId, admitted],
    [otherLocationMac, "cli-c", userId, admitted],
    [substoMac, "cli-substo", substoId, claudeFailed],
  ] as const;
  assert.equal(notices.length, expected.length);
  for (const [id, locationId, owner, check] of expected) {
    const model = "model" in check ? check.model : null;
    const key = [id, check.provider, check.version, check.result, model].filter(Boolean).join(":");
    const notice = notices.find(item => (item.payload as { key?: string })?.key === key);
    assert.ok(notice);
    assert.equal(notice.userId, owner);
    assert.equal(notice.locationId, locationId);
    assert.deepEqual(notice.deliveries.map(item => [item.channel, item.status, item.attemptCount]), [["in_app", "delivered", 1]]);
    assert.ok(notice.deliveries[0].deliveredAt);
    assert.ok(notice.body?.includes(check.version));
    if (model) assert.ok(notice.body?.includes(model));
    if (check.result === "admitted") {
      assert.match(notice.title, /is ready/);
      assert.match(notice.body!, /passed the restricted tool check/);
    } else {
      assert.match(notice.title, /needs a Knowledge check/);
      assert.match(notice.body!, /did not pass/);
      assert.match(notice.body!, model ? /another subscription model/ : /Open Computer settings/);
    }
    const href = check.result === "failed" && model
      ? "/settings/ai#ai-task-research"
      : `/settings/computer?from=studio#knowledge-cli-${id}`;
    clickAccess = { internalUserId: owner, locationId: "cli-other" };
    assert.deepEqual(await markUserNotificationRead(notice.id, { clicked: true }),
      { success: false, error: "Notification is unavailable" });
    clickAccess = { internalUserId: owner, locationId };
    assert.deepEqual(await markUserNotificationRead(notice.id, { clicked: true }), { success: true, href });
  }
});

test("delivery rechecks the device, current access and recovery action after selection", async () => {
  const { deliverKnowledgeCliNotifications } = await import("../../lib/studio/knowledge-cli-notifications");
  const location = "cli-race";
  const userId = await member(location, "race-owner");
  await member(location, "former-member");
  const optedOut = await member(location, "opted-out");
  await selectResearchModel(location, modelFailed.model);
  const revoked = await device(location, "estio", "race-owner", [admitted]);
  const stale = await device(location, "estio", "race-owner", [admitted]);
  const recovered = await device(location, "estio", "race-owner", [modelFailed]);
  await device(location, "estio", "race-owner", [modelFailed]);
  await device(location, "estio", "former-member", [admitted]);
  await device(location, "estio", "opted-out", [admitted]);
  const current = await device(location, "estio", "race-owner", [admitted]);
  beforeTransaction = async () => {
    beforeTransaction = undefined;
    await db.$executeRaw`UPDATE studio.studio_devices SET revoked_at=now() WHERE id=${revoked}::uuid`;
    await db.$executeRaw`UPDATE studio.studio_devices SET seen_at=now()-interval '2 days' WHERE id=${stale}::uuid`;
    await db.$executeRaw`UPDATE studio.studio_devices SET report=jsonb_set(report,'{knowledgeCliChecks}','[]') WHERE id=${recovered}::uuid`;
    await selectResearchModel(location, "new-current-model");
    await db.$executeRaw`UPDATE public."UserTaskReminderPreference" SET enabled=false WHERE "userId"=${optedOut}`;
    await db.$executeRaw`DELETE FROM public."UserLocationRole" WHERE "userId"='estio:former-member' AND "locationId"=${location}`;
  };
  transactionCount = 0;
  await deliverKnowledgeCliNotifications();
  assert.equal(transactionCount, 7);
  const notices = await db.userNotification.findMany({ where: { locationId: location } });
  assert.deepEqual(notices.map(item => [item.userId, item.deepLinkUrl]),
    [[userId, `/settings/computer?from=studio#knowledge-cli-${current}`]]);
  // The unselected check stays suppressed on subsequent sweeps.
  await deliverKnowledgeCliNotifications();
  assert.equal(await db.userNotification.count({ where: { locationId: location } }), 1);
});

test("quiet-hour release sends only a fresh, still-selected model failure", async () => {
  const { deliverKnowledgeCliNotifications } = await import("../../lib/studio/knowledge-cli-notifications");
  const location = "cli-quiet";
  const userId = await member(location, "after-quiet");
  await selectResearchModel(location, modelFailed.model);
  const currentMac = await device(location, "estio", "after-quiet", [modelFailed]);
  const recovered = await device(location, "estio", "after-quiet", [modelFailed]);
  const offline = await device(location, "estio", "after-quiet", [modelFailed]);
  await db.$executeRaw`UPDATE public."UserTaskReminderPreference" SET "quietHoursEnabled"=true,
    "quietHoursStartHour"=0,"quietHoursEndHour"=0 WHERE "userId"=${userId}`;
  transactionCount = 0;
  await deliverKnowledgeCliNotifications();
  assert.equal(transactionCount, 0);
  await db.$executeRaw`UPDATE studio.studio_devices SET report=jsonb_set(report,'{knowledgeCliChecks}','[]') WHERE id=${recovered}::uuid`;
  await db.$executeRaw`UPDATE studio.studio_devices SET seen_at=now()-interval '2 hours' WHERE id=${offline}::uuid`;
  await db.$executeRaw`UPDATE public."Location" SET "timeZone"='Pacific/Kiritimati' WHERE id=${location}`;
  await db.$executeRaw`UPDATE public."UserTaskReminderPreference" SET
    "quietHoursStartHour"=(extract(hour from now() AT TIME ZONE 'Pacific/Kiritimati')::int+4)%24,
    "quietHoursEndHour"=(extract(hour from now() AT TIME ZONE 'Pacific/Kiritimati')::int+8)%24 WHERE "userId"=${userId}`;
  await deliverKnowledgeCliNotifications();
  const notices = await db.userNotification.findMany({ where: { locationId: location } });
  assert.equal(notices.length, 1);
  assert.equal((notices[0].payload as { key: string }).key, `${currentMac}:codex:0.177.3:failed:synthetic-model`);
  assert.equal(notices[0].deepLinkUrl, "/settings/ai#ai-task-research");
});

test("a failing owner cannot take the entire 50-attempt batch", async () => {
  const { deliverKnowledgeCliNotifications } = await import("../../lib/studio/knowledge-cli-notifications");
  const location = "cli-budget";
  const failingUser = await member(location, "failing");
  const healthyUser = await member(location, "healthy");
  await db.$executeRaw`INSERT INTO studio.studio_devices (location_id,app,name,created_by,request_id,seen_at,report)
    SELECT ${location},'estio','Fixture Mac','failing',gen_random_uuid(),now(),
      jsonb_build_object('knowledgeCliChecks', ${JSON.stringify([admitted])}::jsonb)
    FROM generate_series(1,55)`;
  await device(location, "estio", "healthy", [admitted]);
  await db.$executeRaw`ALTER TABLE public."UserNotification" ADD CONSTRAINT fixture_delivery_failure
    CHECK ("userId" <> 'estio:failing')`;
  try {
    transactionCount = 0;
    await deliverKnowledgeCliNotifications();
    assert.equal(transactionCount, 50);
    assert.equal(await db.userNotification.count({ where: { userId: healthyUser } }), 1);
    assert.equal(await db.userNotification.count({ where: { userId: failingUser } }), 0);
  } finally {
    await db.$executeRaw`ALTER TABLE public."UserNotification" DROP CONSTRAINT fixture_delivery_failure`;
  }
  await deliverKnowledgeCliNotifications();
  await deliverKnowledgeCliNotifications();
  assert.equal(await db.userNotification.count({ where: { userId: failingUser } }), 55);
  assert.equal(await db.userNotification.count({ where: { userId: healthyUser } }), 1);
});
