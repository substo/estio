import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../db";
import { createDbStudioQueue } from "../../worker/queue";
import { prismaActorSource } from "../actor";
import { createTrendsAuthority } from "../authority";
import { youtubeProfileConnectionSource } from "../connection-sources";
import { createConnectionsService } from "../connections/service";
import type { TrendsApp } from "../contract";
import { monitorIssue, type MonitorCommand } from "../monitor-policy";
import { createMonitorService, type MonitorResult } from "../monitor-service";
import { studioOptInSource } from "../opt-in";
import { dispatchTrendsMonitors } from "./dispatch";
import { FIXTURE_REGISTER, YT_API_KEY, ytPlaylist, ytVideo } from "./test-support";
import { createTrendsMonitorHandler } from "./worker";

const url = process.env.STUDIO_TEST_DATABASE_URL;
const fixtureUrl = process.env.STUDIO_TEST_FIXTURE_DATABASE_URL;
function localUrl(raw: string, role: string) {
  const local = new URL(raw);
  assert.equal(local.username, role);
  assert.equal(local.hostname, "localhost");
  assert.equal(local.port, process.env.STUDIO_TEST_PORT);
  assert.equal(local.pathname, "/trends_service");
  assert.match(local.searchParams.get("host") ?? "", /^\/.*\/estio-trends-monitor\.[^/]+\/socket$/);
  assert.equal(process.env.DATABASE_URL, url);
  assert.equal(process.env.DIRECT_URL, url);
  assert.equal(process.env.LC_ALL, "C");
  return raw;
}
const client = url ? new PrismaClient({ datasources: { db: { url: localUrl(fixtureUrl!, "studio_test") } } }) : null;
const db = createStudioDb(client!);
const runtimeClient = url ? new PrismaClient({ datasources: { db: { url: localUrl(url, "estio_app") } } }) : null;
const runtimeDb = createStudioDb(runtimeClient!);
const dbTest = url ? test : test.skip;
const ESTIO = "mon-est-a";
const SUBSTO = "mon-sub-a";
const WATCH = "b0000000-0000-4000-8000-000000000001";
const WATCH_TWO = "b0000000-0000-4000-8000-000000000002";
const WATCH_THREE = "b0000000-0000-4000-8000-000000000003";
const SUBSTO_WATCH = "b0000000-0000-4000-8000-000000000201";
const OWNER = "mn_admin_a";
const ownerConnection = `google_youtube:estio:${OWNER}`;
const publicFields = ["id", "publishedAt", "viewCount"];

before(async () => {
  if (!client) return;
  const [marker] = await client.$queryRaw<Array<{ port: number }>>`select port from public.estio_disposable_marker`;
  assert.equal(marker?.port, Number(process.env.STUDIO_TEST_PORT));
  const [runtime] = await runtimeClient!.$queryRaw<Array<{ role: string; port: number; local: boolean }>>`
    select current_user::text as role, port, inet_server_addr() is null as local from public.estio_disposable_marker`;
  assert.deepEqual(runtime, { role: "estio_app", port: marker.port, local: true });
  for (const [locationId, app, userId] of [[ESTIO, "estio", OWNER], [SUBSTO, "substo", "mn_sub_admin"]]) {
    await db.call("studio_trends_set_enabled", { p_location_id: locationId, p_app: app, p_user: userId, p_enabled: true, p_expected_version: 0 });
  }
});
after(async () => { await Promise.all([client?.$disconnect(), runtimeClient?.$disconnect()]); });

function world(options: {
  userId?: string; app?: TrendsApp; active?: string; verified?: boolean; readVerified?: boolean; impersonating?: boolean;
  configured?: boolean; stopped?: boolean; enabled?: boolean;
} = {}) {
  const { userId = OWNER, app = "estio", active = ESTIO, verified = true, readVerified = true,
    impersonating = false, configured = true, stopped = false, enabled = true } = options;
  const actors = prismaActorSource(runtimeClient!, runtimeDb);
  const source = youtubeProfileConnectionSource(runtimeDb, () => "client-1");
  const optIn = studioOptInSource(runtimeDb);
  const getAccess = async (locationId: string) => {
    if (locationId !== active) return null;
    const { role } = await actors.load({ app, userId, locationId });
    return { access: { app, userId, locationId, locationName: "Fixture", role: role ?? "none" },
      member: role !== null, isAdmin: role === "ADMIN", available: enabled, enabled: enabled && (await optIn.read(app, locationId)).enabled, settingsVersion: 1 };
  };
  const isImpersonating = async () => impersonating;
  const connections = createConnectionsService({ db: runtimeDb, getAccess, isImpersonating, source });
  const register = readVerified ? FIXTURE_REGISTER : FIXTURE_REGISTER.filter(e => e.operation !== "post.read_public_metrics");
  const authority = createTrendsAuthority({ actors, connections: source, optIn, ...(verified ? { register } : {}) });
  const service = createMonitorService({
    db: runtimeDb, transaction: work => runtimeClient!.$transaction(tx => work(createStudioDb(tx))),
    getAccess, isImpersonating, connectionSource: source, connections,
    authority,
    credentialIssue: () => configured ? null : monitorIssue("not_configured"),
    env: { STUDIO_TRENDS_STOPPED_PROVIDERS: stopped ? "google" : "" },
  });
  return { ...service, authority, share: (share: boolean) => connections.setShare(active, { connectionId: ownerConnection, share }) };
}

function value<T>(result: MonitorResult<T>) {
  assert.ok(result.ok, JSON.stringify(result));
  return result.data;
}
function rejects<T>(result: MonitorResult<T>, code: string) {
  assert.ok(!result.ok, JSON.stringify(result));
  assert.equal(result.error.code, code);
}
type Draft = Extract<MonitorCommand, { action: "save" }>;
const draft = (channelRecordId: string, extra: Partial<Draft> = {}): Draft => ({
  action: "save", monitorId: null, expectedVersion: null, channelRecordId, scope: "rival_public", connectionId: null,
  fields: publicFields, languages: ["en"], topics: ["Homes"], markets: ["Cyprus"], cadenceMinutes: 120, dailyCallBudget: 6, ...extra,
});
const tables = () => client!.$queryRaw`
  select (select count(*) from studio.studio_records) as library,
    (select count(*) from studio.studio_jobs) as jobs,
    (select count(*) from studio.studio_trends_contenders) as contenders
`;
async function row(service: ReturnType<typeof world>, locationId: string, watched: string) {
  const list = value(await service.list(locationId));
  const result = list?.monitors.find(monitor => monitor.channelRecordId === watched);
  assert.ok(result);
  return result;
}

dbTest("real SQL binds a draft to its watch and requires schedule and each read for consent", async t => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected provider call"); });
  const before = await tables();
  const ready = world();
  rejects(await ready.command(ESTIO, draft(SUBSTO_WATCH)), "channel_not_found");
  rejects(await ready.command(ESTIO, draft(WATCH, { dailyCallBudget: 2 })), "daily_budget_too_low");
  rejects(await ready.command(ESTIO, draft(WATCH, { fields: ["secretPayload"] })), "field_not_permitted");
  value(await ready.command(ESTIO, draft(WATCH, { fields: ["viewCount"] })));
  const incomplete = await row(ready, ESTIO, WATCH);
  assert.equal(incomplete.externalAccountId, "UC" + "1".padStart(22, "a"));
  const start = { action: "start", monitorId: incomplete.id, expectedVersion: incomplete.version, consent: true } as const;
  rejects(await ready.command(ESTIO, start), "field_not_permitted");
  rejects(await world({ verified: false }).command(ESTIO, start), "capability_unverified");
  rejects(await world({ readVerified: false }).command(ESTIO, start), "capability_unknown");
  rejects(await world({ configured: false }).command(ESTIO, start), "not_configured");
  rejects(await world({ stopped: true }).command(ESTIO, start), "provider_stopped");

  value(await ready.command(ESTIO, draft(WATCH, { monitorId: incomplete.id, expectedVersion: incomplete.version })));
  rejects(await ready.command(ESTIO, start), "version_conflict");
  const saved = await row(ready, ESTIO, WATCH);
  const starts = await Promise.all([ready.command(ESTIO, { ...start, expectedVersion: saved.version }),
    ready.command(ESTIO, { ...start, expectedVersion: saved.version })]);
  assert.equal(starts.filter(result => result.ok).length, 1);
  const active = await row(ready, ESTIO, WATCH);
  assert.equal(active.status, "active");
  const consent = await db.one<{ operations: string[]; evidence_ids: string[]; fields: string[] }>(
    Prisma.sql`select operations, evidence_ids, fields from studio.studio_trends_monitor_consents
      where location_id = ${ESTIO} and monitor_id = ${active.id}::uuid`);
  assert.deepEqual(consent?.operations, ["monitor.schedule", "post.read_public_metrics", "post.read_public_metadata"]);
  assert.equal(consent?.evidence_ids.length, 3);
  assert.deepEqual(consent?.fields, publicFields);
  assert.deepEqual(await tables(), before);
  value(await ready.command(ESTIO, { action: "pause", monitorId: active.id, expectedVersion: active.version }));
});

dbTest("consent lifecycle, refresh holds, direct membership and both editions use real SQL", async t => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected provider call"); });
  const before = await tables();
  const ready = world({ userId: "mn_sub_admin", app: "substo", active: SUBSTO });
  const command = (action: "start" | "pause" | "resume" | "revoke" | "refresh", monitor: { id: string; version: number }): MonitorCommand => {
    const base = { monitorId: monitor.id, expectedVersion: monitor.version };
    return action === "start" ? { action, ...base, consent: true } : { action, ...base };
  };
  rejects(await world({ userId: "mn_platform" }).list(ESTIO), "not_member");
  rejects(await world({ userId: "mn_member_a" }).command(ESTIO, draft(WATCH_TWO)), "role_required");
  rejects(await world({ impersonating: true }).command(ESTIO, draft(WATCH_TWO)), "not_member");
  rejects(await ready.command(ESTIO, draft(WATCH_TWO)), "not_member");

  const settings = value(await ready.list(SUBSTO))!.preferences;
  value(await ready.command(SUBSTO, { action: "preferences", expectedVersion: settings.version, languages: ["el"], topics: ["Story"], markets: ["Cyprus"] }));
  assert.deepEqual(value(await ready.list(SUBSTO))!.preferences.topics, ["Story"]);
  rejects(await ready.command(SUBSTO, { action: "preferences", expectedVersion: settings.version, languages: [], topics: [], markets: [] }), "version_conflict");
  value(await ready.command(SUBSTO, draft(SUBSTO_WATCH)));
  let monitor = await row(ready, SUBSTO, SUBSTO_WATCH);
  value(await ready.command(SUBSTO, command("start", monitor)));
  monitor = await row(ready, SUBSTO, SUBSTO_WATCH);
  assert.deepEqual(monitor.coverage, { postsTracked: 0, observations: 0, lastObservedAt: null, checksPlanned: 0, checksDone: 0, checksMissed: 0, checksSkippedBudget: 0, nextCheckAt: null });
  const refresh = value(await ready.command(SUBSTO, command("refresh", monitor)));
  assert.equal("outcome" in refresh && refresh.outcome, "scheduled");
  await client!.$executeRaw`update studio.studio_trends_monitors set backoff_until = now() + interval '1 hour' where id = ${monitor.id}::uuid`;
  const held = value(await ready.command(SUBSTO, command("refresh", monitor)));
  assert.equal("outcome" in held && held.outcome, "backoff");
  value(await ready.command(SUBSTO, command("pause", monitor)));
  monitor = await row(ready, SUBSTO, SUBSTO_WATCH);
  value(await ready.command(SUBSTO, command("resume", monitor)));
  monitor = await row(ready, SUBSTO, SUBSTO_WATCH);
  assert.equal(monitor.consentVersion, 1);
  value(await ready.command(SUBSTO, command("pause", monitor)));
  monitor = await row(ready, SUBSTO, SUBSTO_WATCH);
  value(await ready.command(SUBSTO, draft(SUBSTO_WATCH, { monitorId: monitor.id, expectedVersion: monitor.version, dailyCallBudget: 7 })));
  monitor = await row(ready, SUBSTO, SUBSTO_WATCH);
  rejects(await ready.command(SUBSTO, command("resume", monitor)), "consent_required");
  value(await ready.command(SUBSTO, command("start", monitor)));
  monitor = await row(ready, SUBSTO, SUBSTO_WATCH);
  assert.equal(monitor.consentVersion, 2);
  const off = world({ userId: "mn_sub_admin", app: "substo", active: SUBSTO, enabled: false });
  rejects(await off.command(SUBSTO, command("refresh", monitor)), "trends_disabled");
  value(await off.command(SUBSTO, command("revoke", monitor)));
  assert.equal((await row(off, SUBSTO, SUBSTO_WATCH)).status, "revoked");
  assert.deepEqual(await tables(), before);
});

dbTest("the owner has to share explicitly, another admin can select the share, and revocation stops both", async t => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected provider call"); });
  const before = await tables();
  const ready = world();
  const ownerDraft = draft(WATCH_TWO, { scope: "own_account", connectionId: ownerConnection, fields: [] });
  value(await ready.command(ESTIO, ownerDraft));
  const monitor = await row(ready, ESTIO, WATCH_TWO);
  rejects(await ready.command(ESTIO, { ...ownerDraft, monitorId: monitor.id, expectedVersion: monitor.version, fields: ["id", "viewCount"] }), "connection_not_shared_with_location");
  assert.ok((await ready.share(true)).ok);
  value(await ready.command(ESTIO, { ...ownerDraft, monitorId: monitor.id, expectedVersion: monitor.version, fields: ["id", "viewCount"] }));
  const saved = await row(ready, ESTIO, WATCH_TWO);
  value(await ready.command(ESTIO, { action: "start", monitorId: saved.id, expectedVersion: saved.version, consent: true }));

  const teammate = world({ userId: "mn_admin_a2" });
  const options = value(await teammate.command(ESTIO, { action: "options", scope: "own_account", channelRecordId: WATCH_THREE, connectionId: ownerConnection }));
  assert.ok("connections" in options && options.connections.some(connection => connection.id === ownerConnection && connection.relation === "shared"));
  assert.ok(!(await teammate.share(false)).ok);
  value(await teammate.command(ESTIO, { ...ownerDraft, channelRecordId: WATCH_THREE, fields: ["id", "viewCount"] }));
  const teamDraft = await row(teammate, ESTIO, WATCH_THREE);
  value(await teammate.command(ESTIO, { action: "start", monitorId: teamDraft.id, expectedVersion: teamDraft.version, consent: true }));
  assert.equal((await row(teammate, ESTIO, WATCH_THREE)).status, "active");
  assert.ok((await ready.share(false)).ok);
  assert.equal((await row(ready, ESTIO, WATCH_TWO)).issue?.code, "connection_revoked");
  assert.equal((await row(teammate, ESTIO, WATCH_THREE)).status, "paused");
  assert.equal((await row(world({ userId: "mn_member_a" }), ESTIO, WATCH_TWO)).connectionId, null);
  assert.deepEqual(await tables(), before);
});

dbTest("coverage displays a real worker observation, keeps it after pause, and detects an active legacy schedule", async t => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected provider call"); });
  const ready = world();
  const watch = "b0000000-0000-4000-8000-000000000004";
  const channelId = "UC" + "4".padStart(22, "a");
  const schedule = "cb000000-0000-4000-8000-000000000001";
  const activation = "cb000000-0000-4000-8000-000000000002";
  await client!.$executeRaw`insert into studio.studio_schedules (location_id, id, preset_id, focus, interval_hours, daily_time, updated_by)
    values (${ESTIO}, ${schedule}::uuid, 'youtube-discovery', '', 24, '10:00', ${OWNER})`;
  await client!.$executeRaw`insert into studio.studio_schedule_recurring
    (location_id, schedule_id, activation_token, enabled, actor_app, authorized_by, schedule_version, selection, snapshot, next_run_at)
    values (${ESTIO}, ${schedule}::uuid, ${activation}::uuid, true, 'estio', ${OWNER}, 1, '{}', '{}', now())`;
  await client!.$executeRaw`insert into studio.platform_youtube_schedule_authorizations
    (location_id, schedule_id, activation_token, app, clerk_user_id, connection_version, source_mode, channel_id, title_prefix)
    select ${ESTIO}, ${schedule}::uuid, ${activation}::uuid, 'estio', ${OWNER}, version, 'approved_channel', ${channelId}, 'Fixture'
    from studio.platform_google_youtube_connections where app = 'estio' and clerk_user_id = ${OWNER}`;
  const options = value(await ready.command(ESTIO, { action: "options", scope: "rival_public", connectionId: null, channelRecordId: watch }));
  assert.ok("legacyOverlap" in options && options.legacyOverlap);

  value(await ready.command(ESTIO, draft(watch)));
  const saved = await row(ready, ESTIO, watch);
  value(await ready.command(ESTIO, { action: "start", monitorId: saved.id, expectedVersion: saved.version, consent: true }));
  const noNetwork = async (): Promise<Response> => assert.fail("Unexpected provider call by dispatcher");
  const dispatch = await dispatchTrendsMonitors(runtimeDb, { authority: ready.authority, env: {}, fetcher: noNetwork });
  assert.equal(dispatch.allowed, 1);
  const queue = createDbStudioQueue(runtimeDb);
  const workerId = "monitor-service-db";
  const [job] = await queue.claim(workerId, 1, 120);
  assert.equal(job.payload.monitorId, saved.id);
  let reads = 0;
  const video = "vid00000006";
  const handler = createTrendsMonitorHandler({
    db: runtimeDb, authority: ready.authority, credentials: async () => ({ apiKey: YT_API_KEY }),
    async fetcher(input) {
      reads++;
      const request = new URL(input);
      assert.equal(request.hostname, "www.googleapis.com");
      if (request.pathname.endsWith("/playlistItems")) return Response.json(ytPlaylist([video]));
      const item = ytVideo({ id: video, ageMs: 1800_000 });
      return Response.json({ items: [{ ...item, snippet: { ...item.snippet as object, channelId } }] });
    },
  });
  await handler(job, { workerId, signal: new AbortController().signal });
  assert.equal(reads, 3);
  assert.equal(await queue.complete(job.id, workerId, {}, job.lease_token), true);
  const checked = await row(world({ userId: "mn_member_a" }), ESTIO, watch);
  assert.equal(checked.legacyOverlap, true);
  assert.equal(checked.coverage.postsTracked, 1);
  assert.equal(checked.coverage.observations, 1);
  assert.ok(checked.coverage.lastObservedAt && checked.lastSuccessAt);
  value(await ready.command(ESTIO, { action: "pause", monitorId: checked.id, expectedVersion: checked.version }));
  const paused = await row(ready, ESTIO, watch);
  assert.equal(paused.coverage.lastObservedAt, checked.coverage.lastObservedAt);
  assert.equal(paused.lastSuccessAt, checked.lastSuccessAt);
});
