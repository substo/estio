import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../db";
import { createDbStudioQueue } from "../../worker/queue";
import { prismaActorSource } from "../actor";
import { createTrendsAuthority } from "../authority";
import { CAPABILITY_REGISTER } from "../capability-register";
import { trendsProviderConnectionSource, youtubeProfileConnectionSource } from "../connection-sources";
import type { CapabilityEvidence } from "../contract";
import { buildClaimCaps } from "../monitoring/budget";
import { dispatchTrendsMonitors } from "../monitoring/dispatch";
import { FIXTURE_REGISTER, YT_API_KEY, ytPlaylist, ytVideo } from "../monitoring/test-support";
import { createTrendsMonitorHandler } from "../monitoring/worker";
import { studioOptInSource } from "../opt-in";
import { createRankingEvidenceReader, readTrendsRankingEvidence, type RankingEvidenceAccess } from "./evidence";

const rawUrl = process.env.STUDIO_TEST_DATABASE_URL;
function localUrl(raw: string, user: string) {
  const local = new URL(raw);
  assert.equal(local.hostname, "localhost");
  assert.equal(local.port, process.env.STUDIO_TEST_PORT);
  assert.equal(local.pathname, "/trends_service");
  assert.match(local.searchParams.get("host") ?? "", /^\/.*\/estio-trends-monitor\.[^/]+\/socket$/);
  assert.equal(process.env.DATABASE_URL, raw);
  assert.equal(process.env.DIRECT_URL, raw);
  assert.equal(process.env.LC_ALL, "C");
  local.username = user;
  return local.href;
}

const owner = rawUrl ? new PrismaClient({ datasources: { db: { url: localUrl(rawUrl, "studio_test") } } }) : null;
const runtime = rawUrl ? new PrismaClient({ datasources: { db: { url: localUrl(rawUrl, "estio_app") } } }) : null;
const db = createStudioDb(runtime!);
const dbTest = rawUrl ? test : test.skip;

const LOCATION = "mon-est-a";
const MEMBER: RankingEvidenceAccess = { app: "estio", locationId: LOCATION, userId: "mn_member_a" };
const ADMIN = "mn_admin_a";
const CHANNEL = "b0000000-0000-4000-8000-000000000001";
const YOUTUBE = "d0000000-0000-4000-8000-000000000001";
const FACEBOOK = "d0000000-0000-4000-8000-000000000002";
const FIRST_RUN = "e0000000-0000-4000-8000-000000000001";
const LATE_RUN = "e0000000-0000-4000-8000-000000000002";
const FB_RUN = "e0000000-0000-4000-8000-000000000003";
const SUB_MONITOR = "d0000000-0000-4000-8000-000000000003";
const SUB_RUN = "e0000000-0000-4000-8000-000000000004";
const YT_EVIDENCE = "youtube.youtube_channel.rival_public.post.read_public_metrics.api_hosted";
const FB_MEDIA = "facebook.facebook_page.own_account.account.read_own_media.api_hosted";
const META = `meta_facebook:estio:${ADMIN}`;
const META_VERSION = "11111111-1111-4111-8111-111111111111";
const OBSERVATIONS = 20_017;

let cutoff: string;
let priorCutoff: string;
let nowCutoff: string;

const fbOwnScore: CapabilityEvidence = {
  ...FIXTURE_REGISTER.find(e => e.platform === "facebook" && e.operation === "score.derive")!,
  id: "fixture.facebook.own_account.score.derive", scope: "own_account",
};

function authority(register: readonly CapabilityEvidence[]) {
  return createTrendsAuthority({
    actors: prismaActorSource(runtime!, db), optIn: studioOptInSource(db), register,
    connections: {
      load: q => q.platform === "youtube"
        ? youtubeProfileConnectionSource(db, () => "client-1").load(q)
        : trendsProviderConnectionSource(db, () => ({ clientId: "fixture-meta", productAccess: [] })).load(q),
    },
  });
}

function makeReader(register: readonly CapabilityEvidence[] = FIXTURE_REGISTER, sourceDb = db) {
  return createRankingEvidenceReader({
    db: sourceDb,
    authority: authority(register),
    deploymentOptIn: { read: async () => ({ enabled: true }) },
  });
}

const page = (access: RankingEvidenceAccess = MEMBER, overrides: Record<string, unknown> = {}) =>
  db.call<Array<Record<string, unknown>>>("studio_trends_ranking_evidence_page", {
    p_location_id: access.locationId, p_app: access.app, p_user: access.userId,
    p_as_of: cutoff, p_filters: {}, p_after_observed_at: null, p_after_id: null, p_page_size: 500,
    ...overrides,
  });

before(async () => {
  if (!owner || !runtime) return;
  const [marker] = await runtime.$queryRaw<Array<{ port: number; role: string; local: boolean }>>`
    SELECT port, current_user::text AS role, inet_server_addr() IS NULL AS local FROM public.estio_disposable_marker`;
  assert.deepEqual(marker, { port: Number(process.env.STUDIO_TEST_PORT), role: "estio_app", local: true });
  const [time] = await owner.$queryRaw<Array<{ cutoff: string; prior: string; current: string }>>`
    SELECT (now() - interval '100 minutes')::text AS cutoff,
      (now() - interval '160 minutes')::text AS prior, now()::text AS current`;
  cutoff = time.cutoff;
  priorCutoff = time.prior;
  nowCutoff = time.current;

  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_settings(location_id,app,enabled,updated_by_clerk_user_id)
    VALUES (${LOCATION},'estio',true,${ADMIN}), ('mon-sub-a','substo',true,'mn_sub_admin')`;
  await owner.$executeRaw`
    INSERT INTO studio.platform_trends_connections(app,clerk_user_id,provider,client_id,version,status,granted_scopes,account_types,external_accounts,access_cipher,expires_at)
    VALUES ('estio',${ADMIN},'meta','fixture-meta',${META_VERSION}::uuid,'active',ARRAY['pages_read_engagement','pages_show_list'],
      ARRAY['facebook_page'],'[]'::jsonb,'{"ciphertext":"x","iv":"y","authTag":"z","keyId":"v1"}'::jsonb,now()+interval '1 day')`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_connection_shares(location_id,app,connection_id,platform,owner_clerk_user_id,connection_version,shared_at)
    VALUES (${LOCATION},'estio',${META},'facebook',${ADMIN},${META_VERSION}::uuid,now()-interval '2 days')`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_monitors(location_id,id,app,channel_record_id,platform,account_type,scope,external_account_id,
      status,consent_version,connection_id,fields,started_by,created_by,created_at)
    VALUES (${LOCATION},${YOUTUBE}::uuid,'estio',${CHANNEL}::uuid,'youtube','youtube_channel','rival_public','UCaaaaaaaaaaaaaaaaaaaaa1',
      'paused',1,NULL,ARRAY['viewCount','publishedAt','id'],${ADMIN},${ADMIN},now()-interval '2 days'),
      (${LOCATION},${FACEBOOK}::uuid,'estio',${CHANNEL}::uuid,'facebook','facebook_page','own_account','12345',
      'paused',1,${META},ARRAY['shares','created_time'],${ADMIN},${ADMIN},now()-interval '2 days'),
      ('mon-sub-a',${SUB_MONITOR}::uuid,'substo','b0000000-0000-4000-8000-000000000201','youtube','youtube_channel','rival_public','UCcccccccccccccccccccccc',
      'paused',1,NULL,ARRAY['viewCount','publishedAt','id'],'mn_sub_admin','mn_sub_admin',now()-interval '2 days')`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_monitor_consents(location_id,monitor_id,version,granted_by,granted_at,
      fields,evidence_ids,operations,route,daily_call_budget,connection_id,connection_version)
    SELECT location_id,id,1,created_by,now()-interval '1 day',fields,
      CASE WHEN platform='youtube' THEN ARRAY[${YT_EVIDENCE},'youtube.youtube_channel.rival_public.post.read_public_metadata.api_hosted',
        'youtube.youtube_channel.rival_public.monitor.schedule.api_hosted']
      ELSE ARRAY[${FB_MEDIA},'facebook.facebook_page.own_account.monitor.schedule.api_hosted'] END,
      CASE WHEN platform='youtube' THEN ARRAY['post.read_public_metrics','post.read_public_metadata','monitor.schedule']
      ELSE ARRAY['account.read_own_media','monitor.schedule'] END,route,daily_call_budget,connection_id,
      CASE WHEN platform='facebook' THEN ${META_VERSION}::uuid END
    FROM studio.studio_trends_monitors`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_monitor_runs(location_id,id,monitor_id,mode,status,consent_version,
      connection_id,connection_version,budget_day,budget_keys,reserved_units,created_at,finished_at)
    SELECT m.location_id, seed.id::uuid,m.id,'observe','committed',1,m.connection_id,
      CASE WHEN m.platform='facebook' THEN ${META_VERSION}::uuid END, current_date,'[]',0,now()-interval '3 hours',
      now()-seed.minutes*interval '1 minute'
    FROM (VALUES (${FIRST_RUN},${YOUTUBE},120),(${LATE_RUN},${YOUTUBE},60),(${FB_RUN},${FACEBOOK},120),
      (${SUB_RUN},${SUB_MONITOR},120)) seed(id,monitor,minutes)
    JOIN studio.studio_trends_monitors m ON m.id=seed.monitor::uuid`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_contenders(location_id,id,app,platform,link_kind,canonical_url,external_id,
      format,author,author_external_id,provenance,evidence_id,created_by_clerk_user_id,created_at)
    SELECT m.location_id,md5(m.id::text||n::text)::uuid,m.app,m.platform,'post',
      'https://test.invalid/'||m.id||'/'||n,n::text,'short','Changed after cutoff','changed_author',
      'scheduled_monitor',CASE WHEN m.platform='youtube' THEN ${YT_EVIDENCE} ELSE ${FB_MEDIA} END,
      m.created_by,now()-interval '5 hours'
    FROM studio.studio_trends_monitors m
    CROSS JOIN LATERAL generate_series(1,CASE WHEN m.id=${YOUTUBE}::uuid THEN ${OBSERVATIONS}::int+4 ELSE 1 END) n`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_origins(location_id,contender_id,origin,monitor_id,submitted_url,actor,created_at)
    SELECT c.location_id,c.id,'monitor',m.id,c.canonical_url,m.created_by,now()-interval '3 hours'
    FROM studio.studio_trends_contenders c JOIN studio.studio_trends_monitors m
      ON c.location_id=m.location_id AND c.platform=m.platform`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_observations(location_id,contender_id,monitor_id,run_id,metric,definition,precision,state,value,
      observed_at,published_at,age_seconds,checkpoint_hours,is_backfill,evidence_id,connection_version,consent_version,delete_by)
    SELECT c.location_id,c.id,m.id,r.id,CASE WHEN c.platform='youtube' THEN 'views' ELSE 'shares' END,
      CASE WHEN c.platform='youtube' THEN 'youtube.viewCount.v1' ELSE 'facebook.shares.v1' END,'exact',
      CASE WHEN c.external_id='2' THEN 'hidden' ELSE 'observed' END,
      CASE WHEN c.external_id='2' THEN NULL ELSE 9007199254740993 END,
      date_trunc('second',now())-interval '150 minutes'+interval '0.123456 seconds',
      CASE WHEN c.external_id=${String(OBSERVATIONS + 3)} THEN now()-interval '70 minutes'
        WHEN c.external_id<>'3' THEN date_trunc('second',now())-interval '510 minutes'+interval '0.123456 seconds' END,
      CASE WHEN c.external_id<>'3' THEN 21600 END,CASE WHEN c.external_id<>'3' THEN 6 END,false,
      CASE WHEN c.external_id=${String(OBSERVATIONS + 4)} THEN 'not-in-consent'
        WHEN c.platform='youtube' THEN ${YT_EVIDENCE} ELSE ${FB_MEDIA} END,r.connection_version,1,
      CASE WHEN c.external_id=${String(OBSERVATIONS + 1)} THEN now()-interval '1 minute' ELSE now()+interval '2 days' END
    FROM studio.studio_trends_contenders c JOIN studio.studio_trends_monitors m
      ON c.location_id=m.location_id AND c.platform=m.platform
    JOIN studio.studio_trends_monitor_runs r ON r.location_id=m.location_id AND r.monitor_id=m.id
    WHERE r.id<>${LATE_RUN}::uuid OR c.external_id='1'`;
  await owner.$executeRaw`
    UPDATE studio.studio_trends_contenders SET visibility='removed',deleted_at_provider=now()
    WHERE external_id=${String(OBSERVATIONS + 2)}`;
  await owner.$executeRaw`ANALYZE studio.studio_trends_observations, studio.studio_trends_contenders,
    studio.studio_trends_origins, studio.studio_trends_monitor_runs`;
});

after(async () => { await Promise.all([owner?.$disconnect(), runtime?.$disconnect()]); });

dbTest("the private role reads a precise keyset and the reader scans beyond 20,000", async () => {
  const [first, second] = await page(MEMBER, { p_filters: { platform: "youtube" }, p_page_size: 2 });
  const [next] = await page(MEMBER, {
    p_filters: { platform: "youtube" }, p_page_size: 1,
    p_after_observed_at: second.observed_at, p_after_id: second.observation_id,
  });
  assert.match(String(first.observed_at), /\.123456/);
  assert.equal(first.observed_at, next.observed_at);
  assert.equal(BigInt(String(next.observation_id)), BigInt(String(second.observation_id)) + BigInt(1));

  const result = await makeReader()(MEMBER, { asOf: cutoff, filters: { platform: "youtube" } });
  assert.ok(result.ok);
  assert.equal(result.observations.length, OBSERVATIONS);
  assert.equal(new Set(result.observations.map(row => row.observationId)).size, OBSERVATIONS);
  assert.ok(result.observations.every(row =>
    row.runId === FIRST_RUN && row.format === null && row.author === null && row.authorExternalId === null
    && row.collectionOperation === "post.read_public_metrics" && row.evidenceId === YT_EVIDENCE && row.consentVersion === "1"
    && row.channelRecordId === CHANNEL && row.route === "api_hosted" && row.provider === "google" && row.connectionId === null
    && Date.parse(row.availableAt) <= Date.parse(cutoff) && Date.parse(row.usableUntil) <= Date.parse(row.deleteBy)));
  assert.equal(result.observations.find(row => row.state === "hidden")?.value, null);
  const observed = result.observations.find(row => row.publishedAt && row.state === "observed");
  assert.equal(observed?.value, "9007199254740993");
  assert.match(observed?.publishedAt ?? "", /\.123456/);
  assert.equal(observed?.ageSeconds, 21_600);
  assert.ok(result.observations.some(row => row.publishedAt === null));
  assert.ok(result.observations.every(row => row.externalPostId !== null));

  assert.deepEqual(await page(MEMBER, { p_as_of: priorCutoff, p_filters: { monitorId: YOUTUBE } }), []);
  const [corrected] = await owner!.$queryRaw<Array<{ contender: string }>>`
    SELECT md5(${YOUTUBE}||'1')::uuid::text AS contender`;
  const correctionArgs = { p_filters: { contenderId: corrected.contender, monitorId: YOUTUBE } };
  assert.deepEqual((await page(MEMBER, correctionArgs)).map(row => row.run_id), [FIRST_RUN]);
  assert.deepEqual(new Set((await page(MEMBER, { ...correctionArgs, p_as_of: nowCutoff })).map(row => row.run_id)),
    new Set([FIRST_RUN, LATE_RUN]));
});

dbTest("tenant, private role, opt-in and query failures expose no pool", async () => {
  const [acl] = await owner!.$queryRaw<Array<{ allowed: boolean; blocked: boolean; public: boolean }>>`
    SELECT has_function_privilege('estio_app',p.oid,'EXECUTE') AS allowed,
      NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
        AND has_function_privilege(oid,p.oid,'EXECUTE')) AS blocked,
      EXISTS(SELECT 1 FROM aclexplode(p.proacl) WHERE grantee=0 AND privilege_type='EXECUTE') AS public
    FROM pg_proc p WHERE p.proname='studio_trends_ranking_evidence_page'`;
  assert.deepEqual(acl, { allowed: true, blocked: true, public: false });

  for (const access of [
    { ...MEMBER, app: "substo" as const },
    { ...MEMBER, locationId: "mon-est-b" },
    { ...MEMBER, userId: "mn_platform" },
  ]) {
    await assert.rejects(page(access), { code: "42501" });
    assert.deepEqual(await makeReader()(access, { asOf: cutoff }), { ok: false, reason: "unavailable" });
  }
  assert.deepEqual(await page(MEMBER, { p_filters: { monitorId: SUB_MONITOR } }), []);
  assert.equal((await page({ app: "substo", locationId: "mon-sub-a", userId: "mn_sub_admin" }))[0]?.monitor_id, SUB_MONITOR);
  await assert.rejects(page(MEMBER, { p_filters: { connectionId: META } }), { code: "22023" });
  await assert.rejects(page(MEMBER, { p_after_id: "1" }), { code: "22023" });
  await assert.rejects(page(MEMBER, { p_as_of: "infinity" }), { code: "22023" });

  await owner!.$executeRaw`UPDATE studio.studio_trends_settings SET enabled=false WHERE location_id=${LOCATION}`;
  try {
    await assert.rejects(page(), { code: "55000" });
    assert.deepEqual(await makeReader()(MEMBER, { asOf: cutoff }), { ok: false, reason: "unavailable" });
  } finally {
    await owner!.$executeRaw`UPDATE studio.studio_trends_settings SET enabled=true WHERE location_id=${LOCATION}`;
  }
});

dbTest("a failed later page discards the partial scan", async () => {
  let calls = 0;
  const sourceDb = {
    ...db,
    call<T>(fn: string, args?: Record<string, unknown>) {
      if (++calls === 2) throw new Error("fixture page failure");
      return db.call<T>(fn, args);
    },
  };
  const query = { asOf: cutoff, filters: { platform: "youtube" as const } };
  assert.deepEqual(await makeReader(FIXTURE_REGISTER, sourceDb)(MEMBER, query), { ok: false, reason: "unavailable" });
  assert.equal(calls, 2);
});

dbTest("the final scan check rejects a consent revoked after the first page", async () => {
  let first = true;
  const sourceDb = {
    ...db,
    async call<T>(fn: string, args?: Record<string, unknown>) {
      const result = await db.call<T>(fn, args);
      if (fn === "studio_trends_ranking_evidence_batch" && first) {
        first = false;
        // Revoke the Substo source here so the later Estio tests can still replay their history.
        await owner!.$executeRaw`UPDATE studio.studio_trends_monitor_consents
          SET revoked_at=now(),revoked_by='mn_sub_admin' WHERE monitor_id=${SUB_MONITOR}::uuid`;
      }
      return result;
    },
  };
  const access = { app: "substo" as const, locationId: "mon-sub-a", userId: "mn_sub_admin" };
  assert.deepEqual(await makeReader(FIXTURE_REGISTER, sourceDb)(access, { asOf: cutoff }), { ok: false, reason: "unavailable" });
  assert.equal(first, false);
});

dbTest("live Phase 1 grants, connection expiry and current consent apply to historical evidence", async () => {
  const query = { asOf: cutoff, filters: { platform: "facebook" as const } };
  const authorized = makeReader([...FIXTURE_REGISTER, fbOwnScore]);
  assert.deepEqual(await makeReader()(MEMBER, query), { ok: false, reason: "unavailable" });
  const result = await authorized(MEMBER, query);
  assert.ok(result.ok);
  assert.equal(result.observations[0]?.connectionVersion, META_VERSION);
  assert.equal(result.observations[0]?.collectionOperation, "account.read_own_media");

  const [selectedRow] = await page(MEMBER, { p_filters: { monitorId: YOUTUBE }, p_page_size: 1 });
  const selected = { asOf: cutoff, filters: { contenderId: String(selectedRow.contender_id) } };
  const withoutMetrics = FIXTURE_REGISTER.filter(item => item.id !== YT_EVIDENCE);
  assert.deepEqual(await readTrendsRankingEvidence(MEMBER, selected), { ok: false, reason: "unavailable" });
  for (const register of [CAPABILITY_REGISTER, withoutMetrics]) {
    assert.deepEqual(await makeReader(register)(MEMBER, selected), { ok: false, reason: "unavailable" });
  }

  await owner!.$executeRaw`UPDATE studio.platform_trends_connections SET expires_at=now()-interval '1 hour' WHERE version=${META_VERSION}::uuid`;
  assert.deepEqual(await page(MEMBER, { p_filters: { monitorId: FACEBOOK } }), []);
  await owner!.$executeRaw`UPDATE studio.platform_trends_connections SET expires_at=now()+interval '1 day' WHERE version=${META_VERSION}::uuid`;
  const newVersion = "22222222-2222-4222-8222-222222222222";
  await owner!.$executeRaw`UPDATE studio.platform_trends_connections SET version=${newVersion}::uuid WHERE version=${META_VERSION}::uuid`;
  assert.deepEqual(await page(MEMBER, { p_filters: { monitorId: FACEBOOK } }), []);
  await owner!.$executeRaw`UPDATE studio.platform_trends_connections SET version=${META_VERSION}::uuid WHERE version=${newVersion}::uuid`;
  await owner!.$executeRaw`UPDATE studio.studio_trends_connection_shares SET revoked_at=now() WHERE connection_id=${META}`;
  assert.deepEqual(await page(MEMBER, { p_filters: { monitorId: FACEBOOK } }), []);
  await owner!.$executeRaw`
    UPDATE studio.studio_trends_monitor_consents SET revoked_at=now(),revoked_by=${ADMIN} WHERE monitor_id=${YOUTUBE}::uuid`;
  assert.deepEqual(await page(MEMBER, { p_filters: { monitorId: YOUTUBE } }), []);
});

dbTest("private worker commits forward-only metadata and replays its original fields and expiry", async () => {
  const who = { p_location_id: LOCATION, p_app: "estio", p_user: ADMIN };
  const channel = "UC" + "a".repeat(21) + "2";
  const video = "snapshot001";
  const metadataId = "youtube.youtube_channel.rival_public.post.read_public_metadata.api_hosted";
  const register = FIXTURE_REGISTER.map(item => item.id === metadataId
    ? { ...item, retention: { ...item.retention, maxDays: 1 } } : item);
  const capabilities = register.filter(item => item.platform === "youtube" && item.scope === "rival_public" &&
    item.operation !== "score.derive" && item.routes.includes("api_hosted") && item.status === "verified");
  const fields = [...new Set(capabilities.flatMap(item => item.allowedFields))].filter(field => field !== "channelTitle");
  const draft = await db.call<{ monitorId: string; version: number }>("studio_trends_monitor_save", {
    ...who, p_monitor_id: null, p_expected_version: null,
    p_channel_record_id: "b0000000-0000-4000-8000-000000000002",
    p_platform: "youtube", p_account_type: "youtube_channel", p_scope: "rival_public",
    p_external_account_id: channel, p_connection_id: null, p_fields: fields,
    p_languages: null, p_markets: null, p_topics: null, p_cadence_minutes: 60, p_daily_call_budget: 12,
  });
  const monitorId = draft.monitorId;
  const started = await db.call<{ version: number }>("studio_trends_monitor_start", {
    ...who, p_monitor_id: monitorId, p_expected_version: draft.version, p_connection_version: null,
    p_evidence_ids: capabilities.map(item => item.id), p_operations: capabilities.map(item => item.operation),
  });

  const gates = authority(register);
  const queue = createDbStudioQueue(db);
  const workerId = "ranking-evidence";
  const context = { workerId, signal: new AbortController().signal };
  let replay: { fn: string; args: Record<string, unknown> } | undefined;
  const legacyDb = { ...db, call<T>(fn: string, args?: Record<string, unknown>) {
    if (fn !== "studio_trends_commit_page") return db.call<T>(fn, args);
    const { p_snapshot: _snapshot, ...legacyArgs } = args!;
    return db.call<T>(fn, legacyArgs);
  } };
  const captureDb = { ...db, call<T>(fn: string, args?: Record<string, unknown>) {
    if (fn === "studio_trends_commit_page") replay = { fn, args: args! };
    return db.call<T>(fn, args);
  } };
  const commit = async (targetDb: typeof db, title: string) => {
    await owner!.$executeRaw`UPDATE studio.studio_trends_monitors SET next_run_at=now() WHERE id=${monitorId}::uuid`;
    const stats = await dispatchTrendsMonitors(db, {
      authority: gates, caps: buildClaimCaps(), env: {}, fetcher: async () => assert.fail("Unexpected subscription request"),
    });
    assert.equal(stats.allowed, 1);
    const [job] = await queue.claim(workerId, 1, 120);
    const result = await createTrendsMonitorHandler({
      db: targetDb,
      authority: gates,
      credentials: async () => ({ apiKey: YT_API_KEY }),
      fetcher: async input => {
        const path = new URL(input).pathname;
        if (path.endsWith("/playlistItems")) return Response.json(ytPlaylist([video]));
        const item = ytVideo({ id: video, ageMs: 0, title, live: "live" });
        Object.assign(item.snippet as object, { channelId: channel, channelTitle: "Unconsented author",
          publishedAt: new Date(Date.now() - 3_600_000).toISOString() });
        return Response.json({ items: [item] });
      },
    })(job, context);
    assert.equal(result.outcome, "committed");
    if (targetDb === captureDb) {
      assert.ok(replay);
      const posts = replay.args.p_posts as Array<{ displayFields: Record<string, unknown> }>;
      const altered = [{ ...posts[0], displayFields: { ...posts[0].displayFields, title: "Retry must not replace the first title" } }];
      assert.deepEqual(await db.call(replay.fn, { ...replay.args, p_posts: altered }), { outcome: "already_committed" });
    }
    assert.equal(await queue.complete(job.id, workerId, {}, job.lease_token), true);
    return String(job.payload.runId);
  };

  const legacyRun = await commit(legacyDb, "Legacy title");
  const legacyCutoff = new Date().toISOString();
  const newRun = await commit(captureDb, "Historical provider title");
  const query = { asOf: new Date().toISOString(), filters: { monitorId } };
  const reader = makeReader(register);
  const [stored] = await owner!.$queryRaw<Array<{ count: number; delete_by: string; fields: Record<string, unknown> }>>`
    SELECT (count(*) OVER ())::int AS count, delete_by::text, fields FROM studio.studio_trends_ranking_metadata
    WHERE location_id=${LOCATION}`;
  assert.equal(stored.count, 1);
  assert.deepEqual(stored.fields, { title: "Historical provider title", channelId: channel, liveBroadcastContent: "live" });
  await assert.rejects(runtime!.$queryRaw`SELECT fields FROM studio.studio_trends_ranking_metadata`, /permission denied/);

  await owner!.$executeRaw`UPDATE studio.studio_trends_contenders SET
    author='Edited now', author_external_id='changed', format='short', display_fields='{"title":"Changed title"}'
    WHERE location_id=${LOCATION} AND external_id=${video}`;
  const result = await reader(MEMBER, query);
  assert.ok(result.ok);
  assert.equal(result.observations.length, 6);
  const older = result.observations.filter(o => o.runId === legacyRun);
  assert.equal(older.length, 3);
  assert.ok(older.every(o => o.metadataSnapshot === null && o.title === null && o.format === null && o.authorExternalId === null));
  const snapshot = result.observations.find(o => o.runId === newRun)!;
  assert.equal(snapshot.metadataSnapshot?.version, 1);
  assert.equal(snapshot.metadataSnapshot.evidenceId, metadataId);
  assert.equal(snapshot.metadataSnapshot.operation, "post.read_public_metadata");
  assert.equal(snapshot.metadataSnapshot.availableAt, snapshot.availableAt);
  assert.equal(snapshot.usableUntil, snapshot.metadataSnapshot.usableUntil);
  assert.equal(Date.parse(stored.delete_by), Date.parse(snapshot.metadataSnapshot.observedAt) + 86_400_000);
  assert.ok(Date.parse(snapshot.deleteBy) > Date.parse(stored.delete_by));
  assert.deepEqual([snapshot.format, snapshot.title, snapshot.authorExternalId, snapshot.author, snapshot.caption, snapshot.sponsored, snapshot.audience],
    ["live", "Historical provider title", channel, null, null, null, null]);

  const historic = await reader(MEMBER, { ...query, asOf: legacyCutoff });
  assert.ok(historic.ok && historic.observations.length === 3);
  assert.ok(historic.observations.every(o => o.runId === legacyRun && o.metadataSnapshot === null));

  const narrowed = register.map(item => item.id !== metadataId ? item
    : { ...item, allowedFields: item.allowedFields.filter(f => f !== "title" && f !== "channelId") });
  const subset = await makeReader(narrowed)(MEMBER, query);
  assert.ok(subset.ok);
  assert.ok(subset.observations.filter(o => o.runId === newRun).every(o => o.format === "live" && o.title === null && o.authorExternalId === null));
  const revoked = register.map(item => item.id !== metadataId ? item : { ...item, status: "documented_unverified" as const });
  assert.deepEqual(await makeReader(revoked)(MEMBER, query), { ok: false, reason: "unavailable" });
  const shortened = register.map(item => item.id !== metadataId ? item
    : { ...item, retention: { ...item.retention, maxDays: 0.000000001 } });
  // This grant also provides publication and identity. The read fails closed when they expire.
  assert.deepEqual(await makeReader(shortened)(MEMBER, query), { ok: false, reason: "unavailable" });

  await owner!.$executeRaw`UPDATE studio.studio_trends_contenders SET visibility='hidden'
    WHERE location_id=${LOCATION} AND external_id=${video}`;
  assert.deepEqual(await reader(MEMBER, query), { ok: true, observations: [] });
  await owner!.$executeRaw`UPDATE studio.studio_trends_contenders SET visibility='visible'
    WHERE location_id=${LOCATION} AND external_id=${video}`;

  // Use a near-finished fixture deadline to exercise expiry at wall clock without a day-long wait.
  const [expiry] = await owner!.$queryRaw<Array<{ delete_by: string }>>`
    UPDATE studio.studio_trends_ranking_metadata SET delete_by=available_at+interval '1 microsecond'
    WHERE run_id=${newRun}::uuid RETURNING delete_by::text`;
  const expired = await reader(MEMBER, query);
  assert.ok(expired.ok && expired.observations.length === 6 && expired.observations.every(o => o.metadataSnapshot === null));
  const purged = await db.call<{ metadataDeleted?: number }>("studio_trends_purge_expired", { p_now: expiry.delete_by, p_limit: 100 });
  assert.equal(purged.metadataDeleted, 1);
  assert.deepEqual(await owner!.$queryRaw`SELECT fields FROM studio.studio_trends_ranking_metadata`, []);

  const stopped = await db.call<{ version: number }>("studio_trends_monitor_pause", {
    ...who, p_monitor_id: monitorId, p_expected_version: started.version,
  });
  const renewed = await db.call<{ version: number }>("studio_trends_monitor_start", {
    ...who, p_monitor_id: monitorId, p_expected_version: stopped.version, p_connection_version: null,
    p_evidence_ids: capabilities.map(item => item.id), p_operations: capabilities.map(item => item.operation),
  });
  const reconsentedRun = await commit(captureDb, "Version two title");
  const reconsented = await reader(MEMBER, { ...query, asOf: new Date().toISOString() });
  assert.ok(reconsented.ok && reconsented.observations.length === 3);
  assert.ok(reconsented.observations.every(o =>
    o.runId === reconsentedRun && o.consentVersion === "2" && o.title === "Version two title"));
  await db.call("studio_trends_monitor_revoke", {
    ...who, p_monitor_id: monitorId, p_expected_version: renewed.version,
  });
  assert.deepEqual(await reader(MEMBER, { ...query, asOf: new Date().toISOString() }), { ok: true, observations: [] });
});
