import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../db";
import { prismaActorSource } from "../actor";
import { createTrendsAuthority } from "../authority";
import { CAPABILITY_REGISTER } from "../capability-register";
import { DEFAULT_INBOX_FILTERS } from "../inbox-policy";
import { createTrendsInbox } from "../inbox-service";
import { FIXTURE_REGISTER } from "../monitoring/test-support";
import { studioOptInSource } from "../opt-in";
import { createRankingCommands } from "./commands";
import { createRankingEvidenceReader, createRankingPatternScanReader } from "./evidence";
import { createRankingPatternService } from "./patterns-service";
import { emptyPreferences, teamPatternRules } from "./preferences";
import { createTrendsRecommendations, type RecommendationQuery } from "./recommendations";
import { createRankingCommandHandlers, createRecommendationListHandler } from "./routes";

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
const ESTIO = "mon-est-a";
const SUBSTO = "mon-sub-a";
const FIRST = "b0000000-0000-4000-8000-000000000001";
const SUB_CHANNEL = "b0000000-0000-4000-8000-000000000201";
const metadataId = "youtube.youtube_channel.rival_public.post.read_public_metadata.api_hosted";
const metricsId = "youtube.youtube_channel.rival_public.post.read_public_metrics.api_hosted";
const scheduleId = "youtube.youtube_channel.rival_public.monitor.schedule.api_hosted";

const allowed = { read: async () => ({ enabled: true }) };
const actors = prismaActorSource(runtime!, db);
const authorityFor = (register = FIXTURE_REGISTER) => createTrendsAuthority({
  actors, register, optIn: studioOptInSource(db), connections: { load: async () => null },
});
const world = { userId: "mn_dual", app: "estio" as "estio" | "substo", impersonating: false };
const authority = authorityFor(FIXTURE_REGISTER.map(entry => entry.operation === "score.derive"
  ? { ...entry, allowedFields: [...entry.allowedFields, "patterns"] } : entry));
const inbox = createTrendsInbox({
  db, actors, authority, envOptIn: allowed, isImpersonating: async () => world.impersonating,
  getAccess: async locationId => ({
    app: world.app, userId: world.userId, locationId, locationName: "Fixture", role: "MEMBER",
  }),
});
const commands = createRankingCommands({
  db, getAccess: inbox.getTrendsInboxAccess, isImpersonating: async () => world.impersonating, readBusinessProfile: async () => null,
});
const reader = createRankingEvidenceReader({ db, authority, deploymentOptIn: allowed });
const patterns = createRankingPatternService({
  db, getAccess: inbox.getTrendsInboxAccess, isImpersonating: async () => world.impersonating, deploymentOptIn: allowed,
  scan: createRankingPatternScanReader({ db, authority, deploymentOptIn: allowed }),
  loadRules: async access => teamPatternRules((await commands.readPreferences(access)).team),
});
const defaultDeps = {
  inbox, activation: () => ({ ranking: true, patterns: false }), readEvidence: reader,
  evaluatePatterns: patterns.evaluate, readPreferences: commands.readPreferences,
};
const feed = createTrendsRecommendations(defaultDeps);
const latest = createTrendsRecommendations({ ...defaultDeps, activation: () => ({ ranking: false, patterns: false }) });
const feedQuery: RecommendationQuery = { sort: "recommended", filters: DEFAULT_INBOX_FILTERS, includeFeatured: true };
const prefs = (patch: Partial<typeof emptyPreferences> = {}) => {
  const { version: _version, ...values } = { ...emptyPreferences, ...patch };
  return values;
};

async function counters() {
  const [counts] = await owner!.$queryRaw<Array<Record<string, string>>>`
    SELECT (SELECT count(*)::text FROM studio.studio_records) AS records,
      (SELECT count(*)::text FROM studio.studio_jobs) AS jobs,
      (SELECT count(*)::text FROM studio.studio_trends_reviews) AS reviews,
      (SELECT count(*)::text FROM studio.studio_trends_review_events) AS decisions,
      (SELECT count(*)::text FROM studio.studio_trends_seen) AS seen,
      (SELECT count(*)::text FROM studio.studio_trends_observations) AS observations,
      (SELECT count(*)::text FROM studio.studio_trends_feedback_events) AS feedback`;
  return counts;
}

before(async () => {
  if (!owner || !runtime) return;
  const [marker] = await runtime.$queryRaw<Array<{ port: number; role: string; local: boolean }>>`
    SELECT port, current_user::text AS role, inet_server_addr() IS NULL AS local FROM public.estio_disposable_marker`;
  assert.deepEqual(marker, { port: Number(process.env.STUDIO_TEST_PORT), role: "estio_app", local: true });
  await owner.$transaction(async sql => {
    await sql.$executeRaw`
      INSERT INTO studio.studio_trends_settings(location_id,app,enabled,updated_by_clerk_user_id)
      VALUES ('mon-est-a','estio',true,'mn_admin_a'), ('mon-est-b','estio',true,'mn_admin_b'),
        ('mon-sub-a','substo',true,'mn_sub_admin')`;
    await sql.$executeRaw`
      INSERT INTO studio.studio_trends_monitors(location_id,id,app,channel_record_id,platform,account_type,scope,external_account_id,
        status,consent_version,fields,started_by,created_by,created_at)
      SELECT r.location_id,md5('monitor'||r.id)::uuid,l."authRealm",r.id,'youtube','youtube_channel','rival_public',
        'UC'||right(md5(r.id::text),22),'paused',1,ARRAY['id','publishedAt','channelId','title','liveBroadcastContent','viewCount'],
        s.updated_by_clerk_user_id,s.updated_by_clerk_user_id,now()-interval '10 days'
      FROM studio.studio_records r JOIN studio.studio_trends_settings s USING(location_id)
      JOIN public."Location" l ON l.id=r.location_id
      WHERE r.id IN (${FIRST}::uuid,'b0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000003',${SUB_CHANNEL}::uuid)`;
    await sql.$executeRaw`
      INSERT INTO studio.studio_trends_monitor_consents(location_id,monitor_id,version,granted_by,granted_at,
        fields,evidence_ids,operations,route,daily_call_budget)
      SELECT location_id,id,1,created_by,now()-interval '9 days',fields,
        ARRAY[${metadataId},${metricsId},${scheduleId}], ARRAY['post.read_public_metadata','post.read_public_metrics','monitor.schedule'],
        route,daily_call_budget FROM studio.studio_trends_monitors`;
    await sql.$executeRaw`
      CREATE TEMP TABLE ranking_fixture ON COMMIT DROP AS
      SELECT m.*,n,md5(m.id::text||n)::uuid AS contender_id,md5('run'||m.id||n)::uuid AS run_id,
        now() - (17-n)*interval '10 hours' - interval '20 minutes' AS observed_at
      FROM studio.studio_trends_monitors m CROSS JOIN generate_series(1,17) n`;
    await sql.$executeRaw`
      INSERT INTO studio.studio_trends_monitor_runs(location_id,id,monitor_id,mode,status,consent_version,
        budget_day,budget_keys,reserved_units,created_at,finished_at)
      SELECT location_id,run_id,id,'observe','committed',1,current_date,'[]',0,observed_at,observed_at FROM ranking_fixture`;
    await sql.$executeRaw`
      INSERT INTO studio.studio_trends_contenders(location_id,id,app,platform,link_kind,canonical_url,external_id,
        format,author,provenance,evidence_id,created_by_clerk_user_id,created_at,monitor_delete_by,language)
      SELECT location_id,contender_id,app,platform,'post','https://fixture.invalid/'||contender_id,
        right(md5(contender_id::text),11),'live','Fixture channel','scheduled_monitor',${metadataId},
        created_by,observed_at,now()+interval '2 days','en' FROM ranking_fixture`;
    await sql.$executeRaw`
      INSERT INTO studio.studio_trends_origins(location_id,contender_id,origin,monitor_id,submitted_url,actor,created_at)
      SELECT f.location_id,f.contender_id,'monitor',f.id,c.canonical_url,f.created_by,f.observed_at FROM ranking_fixture f
      JOIN studio.studio_trends_contenders c ON c.location_id=f.location_id AND c.id=f.contender_id`;
    await sql.$executeRaw`
      INSERT INTO studio.studio_trends_reviews(location_id,contender_id)
      SELECT location_id,contender_id FROM ranking_fixture`;
    await sql.$executeRaw`
      INSERT INTO studio.studio_trends_observations(location_id,contender_id,monitor_id,run_id,metric,definition,precision,state,value,
        observed_at,published_at,age_seconds,checkpoint_hours,evidence_id,consent_version,delete_by)
      SELECT location_id,contender_id,id,run_id,'views','youtube.viewCount.v1','exact','observed',
        CASE WHEN n=17 THEN 24000 ELSE 6000 END,observed_at,observed_at-interval '6 hours',21600,6,${metricsId},1,now()+interval '1 day'
      FROM ranking_fixture`;
    await sql.$executeRaw`
      INSERT INTO studio.studio_trends_ranking_metadata(location_id,run_id,contender_id,
        operation,evidence_id,observed_at,available_at,delete_by,fields)
      SELECT location_id,run_id,contender_id,'post.read_public_metadata',${metadataId},observed_at,observed_at,
        now()+interval '1 day',jsonb_build_object('channelId',external_account_id,'liveBroadcastContent','live',
          'title',CASE WHEN n=17 THEN 'Local home tours #property' ELSE 'Regular post' END) FROM ranking_fixture`;
  });
});

after(async () => { await Promise.all([owner?.$disconnect(), runtime?.$disconnect()]); });

dbTest("the same read path ranks an authorized fixture in both editions and pages without duplicates", async () => {
  const before = await counters();
  for (const [app, location, count] of [["estio", ESTIO, 3], ["substo", SUBSTO, 1]] as const) {
    world.app = app;
    const first = await feed(location, { ...feedQuery, limit: 1 });
    assert.ok(first.ok, JSON.stringify(first));
    assert.equal(first.data.effectiveSort, "recommended");
    assert.equal(first.data.rankingStatus, "ready");
    assert.equal(first.data.topPicks.length, count);
    assert.ok(first.data.items.every(entry => entry.recommendation?.lift === 4 && entry.recommendation.peerCount === 16));
    assert.doesNotMatch(JSON.stringify(first.data), /rankingEvidenceId|evidenceObservationIds|connectionVersion|metadataSnapshot|externalAccountId/);
    const visited = first.data.items.map(entry => entry.item.id);
    let cursor = first.data.nextCursor;
    while (cursor) {
      const next = await feed(location, { ...feedQuery, limit: 1, cursor });
      assert.ok(next.ok, JSON.stringify(next));
      assert.equal(next.data.asOf, first.data.asOf);
      visited.push(...next.data.items.map(entry => entry.item.id));
      cursor = next.data.nextCursor;
    }
    assert.equal(new Set(visited).size, count);
    assert.equal(visited.length, count);
    const featuredOnly = await feed(location, { ...feedQuery, includeFeatured: false });
    assert.ok(featuredOnly.ok && featuredOnly.data.items.length === 0 && featuredOnly.data.topPicks.length === count);
  }
  world.app = "estio";
  assert.deepEqual(await counters(), before);
});

dbTest("channels, filters, pattern switches and failed optional work preserve accessible inbox states", async () => {
  const scoped = await feed(ESTIO, { ...feedQuery, channelRecordId: FIRST, filters: { ...DEFAULT_INBOX_FILTERS, topic: "home tours", q: "Fixture" } });
  assert.ok(scoped.ok && scoped.data.items.length === 1 && scoped.data.effectiveSort === "recommended");
  const latestChannel = await latest(ESTIO, { ...feedQuery, channelRecordId: FIRST, sort: "latest" });
  assert.ok(latestChannel.ok && latestChannel.data.items.length === 17);
  const foreign = await latest(ESTIO, { ...feedQuery, channelRecordId: SUB_CHANNEL });
  assert.ok(foreign.ok && foreign.data.items.length === 0);
  const wrongRealm = await feed(SUBSTO, feedQuery);
  assert.ok(!wrongRealm.ok && wrongRealm.error.code === "not_member");
  const first = await feed(ESTIO, { ...feedQuery, limit: 1 });
  assert.ok(first.ok && first.data.nextCursor);
  const mismatchedCursor = await feed(ESTIO, { ...feedQuery, channelRecordId: FIRST, cursor: first.data.nextCursor });
  assert.ok(!mismatchedCursor.ok && mismatchedCursor.error.code === "conflict");
  const unauthorized = createTrendsRecommendations({
    ...defaultDeps,
    readEvidence: createRankingEvidenceReader({ db, authority: authorityFor(CAPABILITY_REGISTER), deploymentOptIn: allowed }),
  });
  const denied = await unauthorized(ESTIO, { ...feedQuery, limit: 1, cursor: first.data.nextCursor });
  assert.ok(denied.ok && denied.data.reset && denied.data.effectiveSort === "latest");
  assert.ok(denied.data.items[0] && denied.data.items[0].recommendation === null);
  const brokenPrefs = createTrendsRecommendations({ ...defaultDeps, readPreferences: async () => { throw Error("read"); } });
  const fallback = await brokenPrefs(ESTIO, feedQuery);
  assert.ok(fallback.ok && fallback.data.effectiveSort === "latest" && fallback.data.items.length === 24);
  const brokenPatterns = createTrendsRecommendations({
    ...defaultDeps, activation: () => ({ ranking: true, patterns: true }), evaluatePatterns: async () => { throw Error("optional"); },
  });
  const stillRanked = await brokenPatterns(ESTIO, feedQuery);
  assert.ok(stillRanked.ok && stillRanked.data.effectiveSort === "recommended" && stillRanked.data.patterns.length === 0);
  const patternsOnly = createTrendsRecommendations({ ...defaultDeps, activation: () => ({ ranking: false, patterns: true }) });
  const only = await patternsOnly(ESTIO, feedQuery);
  assert.ok(only.ok && only.data.effectiveSort === "latest" && only.data.patterns.length > 0);
  assert.ok(only.data.patterns.every(pattern => pattern.kind === "new_pattern" && pattern.creatorCount === 3));
  assert.doesNotMatch(JSON.stringify(only.data.patterns), /observationId/);
  const rising = await feed(ESTIO, { ...feedQuery, sort: "rising" });
  assert.ok(rising.ok && rising.data.effectiveSort === "rising" && rising.data.items.length === 0);
});

dbTest("direct membership controls scoped preferences and the team topic rules reach patterns", async () => {
  const initial = await commands.preferences(ESTIO);
  assert.ok(initial.ok);
  assert.equal(initial.data.canManageTeam, false);
  assert.equal(initial.data.personal.version, 0);
  const forbidden = await commands.savePreferences(ESTIO, { scope: "team", expectedVersion: 1, preferences: prefs() });
  assert.ok(!forbidden.ok && forbidden.error.code === "admin_required");
  const own = await commands.savePreferences(ESTIO, {
    scope: "personal", expectedVersion: 0, preferences: prefs({ topics: ["Property"], aliases: [{ topic: "Property", phrases: ["home tours"] }], markets: ["Nicosia"] }),
  });
  assert.ok(own.ok && own.data.preferences.version === 1);
  const picks = await feed(ESTIO, feedQuery);
  assert.ok(picks.ok && picks.data.topPicks.length === 3);
  assert.ok(picks.data.topPicks.every(entry => entry.recommendation?.matchedTopic === "Property"));
  world.app = "substo";
  const separate = await commands.preferences(SUBSTO);
  assert.ok(separate.ok && separate.data.canManageTeam && separate.data.personal.version === 0);
  assert.ok(await commands.savePreferences(SUBSTO, {
    scope: "team", expectedVersion: 1, preferences: prefs({ excludedTopics: ["Property"] }),
  }).then(result => result.ok));
  const noPicks = await feed(SUBSTO, feedQuery);
  assert.ok(noPicks.ok && noPicks.data.topPicks.length === 0 && noPicks.data.effectiveSort === "latest");
  world.app = "estio";
  world.userId = "mn_admin_a";
  assert.ok(await commands.savePreferences(ESTIO, {
    scope: "team", expectedVersion: 1, preferences: prefs({ topics: ["Market updates"], aliases: [{ topic: "Market updates", phrases: ["home tours", "property"] }] }),
  }).then(result => result.ok));
  const second = await commands.savePreferences(ESTIO, { scope: "team", expectedVersion: 1, preferences: prefs() });
  assert.ok(!second.ok && second.error.code === "conflict");
  const withPatterns = createTrendsRecommendations({ ...defaultDeps, activation: () => ({ ranking: true, patterns: true }) });
  const withAlias = await withPatterns(ESTIO, feedQuery);
  assert.ok(withAlias.ok && withAlias.data.patterns[0]?.topic === "Market updates");
  const reset = await commands.savePreferences(ESTIO, { scope: "team", expectedVersion: 2, preferences: prefs() });
  assert.ok(reset.ok);
  world.userId = "mn_dual";
});

dbTest("feedback is actor scoped, idempotent and fenced by review and feedback versions in both editions", async () => {
  for (const [app, location] of [["estio", ESTIO], ["substo", SUBSTO]] as const) {
    world.app = app;
    const first = await latest(location, feedQuery);
    assert.ok(first.ok);
    const id = first.data.items[0].item.id;
    const before = await counters();
    const vote = { action: "usefulness", value: "useful", expectedReviewVersion: 1, expectedVersion: 0, idempotencyKey: randomUUID() };
    const [one, two] = await Promise.all([commands.recordFeedback(location, id, vote), commands.recordFeedback(location, id, vote)]);
    assert.ok(one.ok && two.ok);
    assert.deepEqual(one, two);
    const reused = await commands.recordFeedback(location, id, { ...vote, value: "not_useful" });
    assert.ok(!reused.ok && reused.error.code === "request_key_reused");
    const idea = { action: "used_as_idea", expectedReviewVersion: 1, expectedVersion: 0, idempotencyKey: randomUUID() };
    assert.ok((await commands.recordFeedback(location, id, idea)).ok);
    const stale = await commands.recordFeedback(location, id, { ...vote, idempotencyKey: randomUUID() });
    assert.ok(!stale.ok && stale.error.code === "conflict");
    const state = await commands.feedback(location, id);
    assert.ok(state.ok && state.data.usefulness?.version === 1 && state.data.usedAsIdea?.version === 1);
    const updated = await commands.recordFeedback(location, id, { ...vote, value: "not_useful", expectedVersion: 1, idempotencyKey: randomUUID() });
    assert.ok(updated.ok && updated.data.feedback.version === 2);
    const after = await counters();
    assert.deepEqual({ ...after, feedback: before.feedback }, before);
    assert.equal(Number(after.feedback) - Number(before.feedback), 3);
    const moved = await inbox.decideContender(location, id, { action: "dismiss", reason: "already_seen", expectedVersion: 1 });
    assert.ok(moved.ok);
    const staleReview = await commands.recordFeedback(location, id, { ...vote, expectedVersion: 2, idempotencyKey: randomUUID() });
    assert.ok(!staleReview.ok && staleReview.error.code === "conflict");
    const replay = await commands.recordFeedback(location, id, vote);
    assert.deepEqual(replay, one);
    const dismissed = await feed(location, { ...feedQuery, filters: { ...DEFAULT_INBOX_FILTERS, state: "dismissed" } });
    assert.ok(dismissed.ok && dismissed.data.items.some(entry => entry.item.id === id && !entry.recommendation));
    world.userId = app === "estio" ? "mn_admin_a" : "mn_sub_admin";
    const privateVote = await commands.feedback(location, id);
    assert.ok(privateVote.ok && privateVote.data.usefulness === null && privateVote.data.usedAsIdea === null);
    world.userId = "mn_dual";
  }
  world.app = "estio";
});

dbTest("origin, impersonation, private grants and scoped data remain fenced through command handlers", async () => {
  const handlers = createRankingCommandHandlers(commands);
  const list = createRecommendationListHandler(feed);
  const request = (origin: string, input: unknown) => new Request("https://estio.co/api/studio/trends/preferences", {
    method: "POST", headers: { origin, host: "estio.co" }, body: JSON.stringify(input),
  });
  const payload = { scope: "personal", expectedVersion: 1, preferences: prefs() };
  assert.equal((await handlers.savePreferences(request("https://else.invalid", payload), ESTIO)).status, 403);
  world.impersonating = true;
  assert.equal((await handlers.savePreferences(request("https://estio.co", payload), ESTIO)).status, 403);
  world.impersonating = false;
  const result = await list(new Request("https://estio.co/api/studio/trends/recommendations?limit=1"), ESTIO);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  for (const table of ["studio_trends_personal_preferences", "studio_trends_feedback_events"]) {
    const [grants] = await runtime!.$queryRaw<Array<{ app: boolean; service: boolean; anon: boolean }>>`
      SELECT has_table_privilege('estio_app',${`studio.${table}`},'SELECT') AS app,
        has_table_privilege('service_role',${`studio.${table}`},'SELECT') AS service,
        has_table_privilege('anon',${`studio.${table}`},'SELECT') AS anon`;
    assert.deepEqual(grants, { app: false, service: false, anon: false });
  }
  for (const command of ["read_ranking_preferences(text,text,text)", "record_feedback(text,text,text,uuid,uuid,text,text,bigint,bigint)"]) {
    const [grants] = await runtime!.$queryRaw<Array<{ app: boolean; service: boolean; anon: boolean }>>`
      SELECT has_function_privilege('estio_app',${`studio.studio_trends_${command}`},'EXECUTE') AS app,
        has_function_privilege('service_role',${`studio.studio_trends_${command}`},'EXECUTE') AS service,
        has_function_privilege('anon',${`studio.studio_trends_${command}`},'EXECUTE') AS anon`;
    assert.deepEqual(grants, { app: true, service: false, anon: false });
  }
  world.userId = "mn_platform";
  const denied = await feed(ESTIO, feedQuery);
  assert.ok(!denied.ok && denied.error.code === "not_member");
  world.userId = "mn_dual";
});

dbTest("bounded filtering visits every eligible ID and hydration fences expired and unavailable posts", async () => {
  const beforeRows = await latest(ESTIO, { ...feedQuery, sort: "latest", limit: 1 });
  assert.ok(beforeRows.ok);
  const ctx = await inbox.getTrendsInboxAccess(ESTIO);
  assert.ok(ctx);
  const large = await owner!.$queryRaw<Array<{ id: string }>>`
    WITH input AS (
      INSERT INTO studio.studio_trends_contenders(location_id,app,platform,link_kind,canonical_url,format,evidence_id,created_by_clerk_user_id)
      SELECT 'mon-est-a','estio','youtube','post','https://fixture.invalid/large/'||n,'unknown','fixture','mn_admin_a'
      FROM generate_series(1,533) n RETURNING id
    )
    INSERT INTO studio.studio_trends_reviews(location_id,contender_id)
      SELECT 'mon-est-a',id FROM input RETURNING contender_id::text AS id`;
  const ids = large.map(row => row.id);
  const [candidate] = await inbox.readRankingCandidates(ctx, ids, DEFAULT_INBOX_FILTERS, {});
  assert.ok(candidate);
  assert.equal((await inbox.readRankingCandidates(ctx, ids, DEFAULT_INBOX_FILTERS, {})).length, 533);
  await owner!.$executeRaw`
    UPDATE studio.studio_trends_contenders SET visibility='hidden'
    WHERE location_id='mon-est-a' AND id=${candidate.id}::uuid`;
  assert.deepEqual(await inbox.hydrateRankingContenders(ctx, [candidate.id], DEFAULT_INBOX_FILTERS, {}), []);
  const cleaned = await owner!.$executeRaw(Prisma.sql`DELETE FROM studio.studio_trends_contenders
    WHERE location_id='mon-est-a' AND canonical_url LIKE 'https://fixture.invalid/large/%'`);
  assert.equal(cleaned, 533);
  const firstRank = await feed(ESTIO, feedQuery);
  assert.ok(firstRank.ok && firstRank.data.items.length);
  const former = firstRank.data.items[0].item.id;
  const racing = createTrendsRecommendations({
    ...defaultDeps, inbox: {
      ...inbox, listContenders: async (...args) => {
        const page = await inbox.listContenders(...args);
        if (args[3] === 1) {
          await owner!.$executeRaw`UPDATE studio.studio_trends_contenders SET visibility='removed'
            WHERE location_id='mon-est-a' AND id=${former}::uuid`;
        }
        return page;
      },
    },
  });
  const changed = await racing(ESTIO, feedQuery);
  assert.ok(changed.ok && changed.data.effectiveSort === "latest" && changed.data.topPicks.length === 0);
  await owner!.$executeRaw`
    UPDATE studio.studio_trends_reviews SET state='imported'
    WHERE location_id='mon-est-a' AND contender_id=${former}::uuid`;
  const imported = await feed(ESTIO, { ...feedQuery, filters: { ...DEFAULT_INBOX_FILTERS, state: "imported" } });
  assert.ok(imported.ok && imported.data.items.some(entry => entry.item.id === former && entry.recommendation === null));
  await owner!.$executeRaw`UPDATE studio.studio_trends_observations SET delete_by=clock_timestamp()-interval '1 second'
    WHERE location_id='mon-est-a'`;
  const expired = await feed(ESTIO, feedQuery);
  assert.ok(expired.ok && expired.data.topPicks.length === 0 && expired.data.effectiveSort === "latest");
});
