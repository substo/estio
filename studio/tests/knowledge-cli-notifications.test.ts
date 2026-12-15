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
    if (property === "$transaction") return async (run: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options?: { isolationLevel?: Prisma.TransactionIsolationLevel }) => {
      transactionCount++;
      await beforeTransaction?.();
      return target.$transaction(run, options);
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
const modelAdmitted = { ...admitted, model: "another-model", checkedAt: Date.now() };

async function device(location: string, app: string, actor: string, checks: unknown) {
  const [row] = await db.$queryRaw<{ id: string }[]>`
    INSERT INTO studio.studio_devices (location_id,app,name,created_by,request_id,seen_at,processing_enabled,report)
    VALUES (${location},${app},'Fixture Mac',${actor},gen_random_uuid(),now(),true,
      jsonb_build_object('knowledgeCliChecks', ${JSON.stringify(checks)}::jsonb, 'deviceAiRouteVersion', 1,
        'knowledgeAgentProviders', '["codex","claude"]'::jsonb,
        'codex', jsonb_build_object('ready', true, 'version', ${admitted.version}::text),
        'claude', jsonb_build_object('ready', true, 'version', ${claudeFailed.version}::text)))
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

async function heartbeat(mac: string, checks: unknown[]) {
  await db.$executeRaw`UPDATE studio.studio_devices SET seen_at=now(),
    report=jsonb_set(report,'{knowledgeCliChecks}',${JSON.stringify(checks)}::jsonb) WHERE id=${mac}::uuid`;
}

// Keep the fixture focused on model notices when CLI version admission was already delivered.
async function admitDevice(location: string, actor: string, checks: unknown[]) {
  const mac = await device(location, "estio", actor, [admitted, ...checks]);
  await db.userNotification.create({ data: {
    userId: `estio:${actor}`, locationId: location, type: "studio_knowledge_cli", title: "Existing CLI admission",
    payload: { key: `${mac}:codex:${admitted.version}:admitted` },
  } });
  return mac;
}

async function overlapSweeps(sweep: () => Promise<void>) {
  const bothSelected = Promise.withResolvers<void>();
  let sweepsAtDelivery = 0;
  beforeTransaction = async () => {
    if (++sweepsAtDelivery === 2) {
      beforeTransaction = undefined;
      bothSelected.resolve();
    }
    await bothSelected.promise;
  };
  try {
    await Promise.all([sweep().finally(bothSelected.resolve), sweep().finally(bothSelected.resolve)]);
  } finally {
    beforeTransaction = undefined;
  }
  assert.equal(sweepsAtDelivery, 2, "both sweeps must select work before delivery");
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

  await overlapSweeps(deliverKnowledgeCliNotifications);
  await deliverKnowledgeCliNotifications();
  const notices = await db.userNotification.findMany({
    where: { locationId: { in: ["cli-b", "cli-c", "cli-other", "cli-substo"] } },
    include: { deliveries: true },
  });
  const expected = [
    [mac, "cli-b", userId, admitted],
    [mac, "cli-b", userId, modelFailed],
    [mac, "cli-b", userId, claudeFailed],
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

test("legacy notices allow recovery and a repeated failure for the same CLI version", { timeout: 10_000 }, async () => {
  const { deliverKnowledgeCliNotifications } = await import("../../lib/studio/knowledge-cli-notifications");
  const location = "cli-transitions";
  const userId = await member(location, "transition-owner");
  const mac = await device(location, "estio", "transition-owner", [admitted]);
  const failed = { ...admitted, result: "failed" };
  const key = (result: string) => `${mac}:codex:${admitted.version}:${result}`;
  const where = { locationId: location, userId };
  // Older payloads can contain only the key. Reading an older row can make its updatedAt the newest.
  for (const [result, daysAgo] of [["admitted", 2], ["failed", 1]] as const) {
    await db.$executeRaw`INSERT INTO public."UserNotification"
      (id,"userId","locationId",type,title,"createdAt","updatedAt","readAt","clickedAt","deepLinkUrl",payload)
      VALUES (${result},${userId},${location},'studio_knowledge_cli',${result},
        now()-make_interval(days=>${daysAgo}::int),now()+make_interval(days=>${daysAgo}::int),
        now(),now(),${`/settings/computer?from=studio#knowledge-cli-${mac}`},jsonb_build_object('key',${key(result)}))`;
  }
  const history = await db.userNotification.findMany({ where, orderBy: { createdAt: "asc" } });
  const delivered = async () => db.userNotification.findMany({
    where, orderBy: { createdAt: "asc" }, include: { deliveries: true },
  });

  await overlapSweeps(deliverKnowledgeCliNotifications);
  assert.equal((await delivered()).length, 3, "the admitted report after the legacy failure needs a recovery notice");
  transactionCount = 0;
  await heartbeat(mac, [{ ...admitted, result: "checking" }, failed]);
  await deliverKnowledgeCliNotifications();
  await heartbeat(mac, [admitted]);
  await deliverKnowledgeCliNotifications();
  assert.equal((await delivered()).length, 3, "checking must not reset the last reported state");
  assert.equal(transactionCount, 0);

  await heartbeat(mac, [failed]);
  await overlapSweeps(deliverKnowledgeCliNotifications);
  await heartbeat(mac, [failed]);
  await deliverKnowledgeCliNotifications();
  const notices = await delivered();
  assert.deepEqual(notices.map(row => (row.payload as { key: string }).key),
    [key("admitted"), key("failed"), key("admitted"), key("failed")]);
  assert.deepEqual(await db.userNotification.findMany({
    where: { id: { in: history.map(row => row.id) } }, orderBy: { createdAt: "asc" },
  }), history);
  for (const notice of notices.slice(2)) {
    assert.deepEqual(notice.deliveries.map(row => [row.channel, row.status, row.attemptCount]), [["in_app", "delivered", 1]]);
    assert.equal(notice.deepLinkUrl, history[0].deepLinkUrl);
  }
});

test("an earlier sweep cannot repeat a failure after another sweep delivers failure and recovery", { timeout: 10_000 }, async () => {
  const { deliverKnowledgeCliNotifications } = await import("../../lib/studio/knowledge-cli-notifications");
  const location = "cli-interleaved";
  await member(location, "interleaved-owner");
  const mac = await device(location, "estio", "interleaved-owner", [admitted]);
  const failed = { ...admitted, result: "failed" };
  await deliverKnowledgeCliNotifications();
  await heartbeat(mac, [failed]);

  const selected = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  beforeTransaction = async () => {
    beforeTransaction = undefined;
    selected.resolve();
    await resume.promise;
  };
  const earlier = deliverKnowledgeCliNotifications();
  try {
    await selected.promise;
    await deliverKnowledgeCliNotifications();
    await heartbeat(mac, [admitted]);
    await deliverKnowledgeCliNotifications();
  } finally {
    resume.resolve();
    await earlier;
  }
  const notices = await db.userNotification.findMany({ where: { locationId: location }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(notices.map(row => (row.payload as { result: string }).result), ["admitted", "failed", "admitted"]);
});

test("the selected model receives one recovery and one repeat failure after a legacy failure", { timeout: 10_000 }, async () => {
  const { deliverKnowledgeCliNotifications } = await import("../../lib/studio/knowledge-cli-notifications");
  const location = "cli-model-transitions";
  const actor = "model-transition-owner";
  await member(location, actor);
  const model = "route:synthetic-model";
  await selectResearchModel(location, model);
  const failed = { ...admitted, result: "failed", model };
  const newVersion = { ...failed, version: "0.177.4" };
  const mac = await device(location, "estio", actor, [admitted, failed]);
  const results = async () => {
    const notices = await db.userNotification.findMany({ where: { locationId: location } });
    return notices.map(row => (row.payload as { key: string }).key.replace(`${mac}:`, "")).sort();
  };
  await deliverKnowledgeCliNotifications();
  await heartbeat(mac, [admitted]);
  await deliverKnowledgeCliNotifications();
  await heartbeat(mac, [admitted, failed, newVersion]);
  await deliverKnowledgeCliNotifications();
  assert.deepEqual(await results(), [
    "codex:0.177.3:admitted", `codex:0.177.3:failed:${model}`,
  ].sort(), "a missing observation or another CLI version cannot change the model failure");

  const clock = Date.now();
  const recovered = { ...failed, result: "admitted", checkedAt: clock };
  for (const checks of [
    [admitted, { ...failed, result: "admitted" }],
    [admitted, { ...recovered, result: "checking" }],
    [admitted, { ...recovered, checkedAt: clock - 2 * 86_400_000 }],
    [admitted, { ...recovered, checkedAt: clock - 1000 }],
    [admitted, { ...recovered, checkedAt: clock + 3_600_000 }],
    [admitted, { ...recovered, version: newVersion.version }],
    [admitted, { ...recovered, model: "other-model" }],
    [admitted, { ...recovered, provider: "claude" }],
    [{ ...admitted, result: "checking" }, recovered],
    [recovered],
  ]) {
    await heartbeat(mac, checks);
    await deliverKnowledgeCliNotifications();
    assert.equal((await results()).length, 2);
  }
  const otherMac = await admitDevice(location, actor, [recovered]);
  await heartbeat(mac, [admitted, recovered]);
  await overlapSweeps(deliverKnowledgeCliNotifications);
  await heartbeat(mac, [admitted, failed]);
  await deliverKnowledgeCliNotifications();
  await heartbeat(mac, [admitted, { ...failed, checkedAt: Date.now() }]);
  await overlapSweeps(deliverKnowledgeCliNotifications);
  await heartbeat(mac, [admitted, recovered]);
  await deliverKnowledgeCliNotifications();
  assert.deepEqual(await results(), [
    "codex:0.177.3:admitted", `codex:0.177.3:admitted:${model}`,
    `codex:0.177.3:failed:${model}`, `codex:0.177.3:failed:${model}`, `${otherMac}:codex:0.177.3:admitted`,
  ].sort());
  const [notice] = await db.userNotification.findMany({ where: { locationId: location,
    payload: { path: ["key"], equals: `${mac}:codex:${admitted.version}:admitted:${model}` } } });
  assert.equal(notice.title, `${model} passed the Knowledge retry`);
  assert.match(notice.body!, /after an earlier failure/);
  assert.equal(notice.deepLinkUrl, `/settings/computer?from=studio#knowledge-cli-${mac}`);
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
  const recovered = await admitDevice(location, "race-owner", [modelFailed]);
  await admitDevice(location, "race-owner", [modelFailed]);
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
  const notices = await db.userNotification.findMany({ where: { locationId: location, title: { not: "Existing CLI admission" } } });
  assert.deepEqual(notices.map(item => [item.userId, item.deepLinkUrl]),
    [[userId, `/settings/computer?from=studio#knowledge-cli-${current}`]]);
  // The unselected check stays suppressed on subsequent sweeps.
  await deliverKnowledgeCliNotifications();
  assert.equal(await db.userNotification.count({ where: { locationId: location, title: { not: "Existing CLI admission" } } }), 1);
});

test("quiet-hour release sends only a fresh, still-selected model failure", async () => {
  const { deliverKnowledgeCliNotifications } = await import("../../lib/studio/knowledge-cli-notifications");
  const location = "cli-quiet";
  const userId = await member(location, "after-quiet");
  await selectResearchModel(location, modelFailed.model);
  const currentMac = await admitDevice(location, "after-quiet", [modelFailed]);
  const recovered = await admitDevice(location, "after-quiet", [modelFailed]);
  const offline = await admitDevice(location, "after-quiet", [modelFailed]);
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
  const notices = await db.userNotification.findMany({ where: { locationId: location, title: { not: "Existing CLI admission" } } });
  assert.equal(notices.length, 1);
  assert.equal((notices[0].payload as { key: string }).key, `${currentMac}:codex:0.177.3:failed:synthetic-model`);
  assert.equal(notices[0].deepLinkUrl, "/settings/ai#ai-task-research");
});

test("model recovery rechecks route, installed version, device state, membership and delivery preferences", async () => {
  const { deliverKnowledgeCliNotifications: sweep } = await import("../../lib/studio/knowledge-cli-notifications");
  const location = "cli-model-controls";
  const actor = "model-controls-owner";
  const userId = await member(location, actor);
  await selectResearchModel(location, modelFailed.model);
  const start = Date.now() - 10_000;
  const mac = await admitDevice(location, actor, [{ ...modelFailed, checkedAt: start }]);
  await sweep();
  const count = () => db.userNotification.count({ where: { userId, locationId: location } });
  assert.equal(await count(), 2);
  const recovery = { ...modelFailed, result: "admitted", checkedAt: start + 1 };
  await heartbeat(mac, [admitted, recovery]);
  await selectResearchModel(location, "other-current-model");
  await sweep();
  assert.equal(await count(), 2);
  await selectResearchModel(location, modelFailed.model);

  const updateDevice = (changes: Prisma.Sql) => db.$executeRaw`UPDATE studio.studio_devices SET ${changes} WHERE id=${mac}::uuid`;
  const controls = [
    [Prisma.sql`processing_enabled=false`, Prisma.sql`processing_enabled=true`],
    [Prisma.sql`paused=true`, Prisma.sql`paused=false`],
    [Prisma.sql`seen_at=now()-interval '2 minutes'`, Prisma.sql`seen_at=now()`],
    [Prisma.sql`revoked_at=now()`, Prisma.sql`revoked_at=NULL`],
    [Prisma.sql`report=report||'{"draining":true}'`, Prisma.sql`report=report-'draining'`],
    [Prisma.sql`report=report||'{"processingBlocked":["disabled"]}'`, Prisma.sql`report=report-'processingBlocked'`],
    [Prisma.sql`report=jsonb_set(report,'{codex,version}','"0.177.4"')`,
      Prisma.sql`report=jsonb_set(report,'{codex,version}','"0.177.3"')`],
    [Prisma.sql`report=report||'{"knowledgeAgentProviders":[]}'`,
      Prisma.sql`report=report||'{"knowledgeAgentProviders":["codex"]}'`],
  ];
  for (const [disable, restore] of controls) {
    await updateDevice(disable);
    await sweep();
    assert.equal(await count(), 2);
    await updateDevice(restore);
  }
  const updatePreference = (changes: Prisma.Sql) =>
    db.$executeRaw`UPDATE public."UserTaskReminderPreference" SET ${changes} WHERE "userId"=${userId}`;
  await updatePreference(Prisma.sql`"quietHoursEnabled"=true,"quietHoursStartHour"=0,"quietHoursEndHour"=0`);
  await sweep();
  assert.equal(await count(), 2);
  await updatePreference(Prisma.sql`"quietHoursEnabled"=false,"inAppEnabled"=false`);
  await sweep();
  assert.equal(await count(), 2);
  await updatePreference(Prisma.sql`"inAppEnabled"=true`);

  beforeTransaction = async () => {
    beforeTransaction = undefined;
    await db.$executeRaw`DELETE FROM public."UserLocationRole" WHERE "userId"=${userId} AND "locationId"=${location}`;
  };
  await sweep();
  assert.equal(await count(), 2);
  await db.$queryRaw`SELECT public.test_member(${location},${actor},'admin')::text`;
  await sweep();
  assert.equal(await count(), 3);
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
