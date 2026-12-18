import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import test, { after, before } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb, type StudioDb } from "../../db";
import { createDbStudioQueue } from "../../worker/queue";
import { prismaActorSource } from "../actor";
import { createTrendsAuthority } from "../authority";
import { combinedOptInSource, envOptInSource, studioOptInSource } from "../opt-in";
import { buildClaimCaps } from "./budget";
import { dispatchTrendsMonitors } from "./dispatch";
import { FIXTURE_REGISTER, YT_API_KEY, YT_CHANNEL, ytPlaylist, ytVideo } from "./test-support";
import { createYoutubeTrendsWebhook, reconcileYoutubeSubscriptions } from "./websub";
import { createTrendsMonitorHandler } from "./worker";

const url = process.env.STUDIO_TEST_DATABASE_URL;
const fixtureUrl = process.env.STUDIO_TEST_FIXTURE_DATABASE_URL;

function disposableUrl(raw: string, role: string): string {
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

const client = url ? new PrismaClient({ datasources: { db: { url: disposableUrl(fixtureUrl!, "studio_test") } } }) : null;
const runtimeClient = url ? new PrismaClient({ datasources: { db: { url: disposableUrl(url, "estio_app") } } }) : null;
const db = createStudioDb(runtimeClient!);
const queue = createDbStudioQueue(db);
const dbTest = url ? test : test.skip;

before(async () => {
  if (!runtimeClient) return;
  const [runtime] = await runtimeClient.$queryRaw<Array<{ role: string; port: number; local: boolean; restricted: boolean }>>`
    select current_user::text as role, port, inet_server_addr() is null as local,
      not (rolsuper or rolbypassrls) as restricted
    from public.estio_disposable_marker join pg_roles on rolname = current_user`;
  assert.deepEqual(runtime, { role: "estio_app", port: Number(process.env.STUDIO_TEST_PORT), local: true, restricted: true });
});
after(async () => { await Promise.all([client?.$disconnect(), runtimeClient?.$disconnect()]); });

const ESTIO = { p_location_id: "mon-est-a", p_app: "estio", p_user: "mn_admin_a" } as const;
const SUBSTO = { p_location_id: "mon-sub-a", p_app: "substo", p_user: "mn_sub_admin" } as const;
const scope = "rival_public";
const evidence = FIXTURE_REGISTER.filter(e => e.platform === "youtube" && e.scope === scope &&
  ["monitor.schedule", "post.read_public_metadata", "post.read_public_metrics"].includes(e.operation));
const fields = [...new Set(evidence.flatMap(e => e.allowedFields))];
const authority = (verified: boolean, optIn = studioOptInSource(db)) => createTrendsAuthority({
  actors: prismaActorSource(runtimeClient!, db),
  connections: { async load() { throw new Error("Public YouTube cannot load a user connection."); } },
  optIn,
  ...(verified ? { register: FIXTURE_REGISTER } : {}),
});
const noNetwork = async (): Promise<Response> => assert.fail("Unexpected provider call");
const video = "vid00000001";

async function createMonitor(who: typeof ESTIO | typeof SUBSTO, channelRecord: string, channel: string) {
  const [settings] = await client!.$queryRaw<Array<{ version: bigint }>>`
    select version from studio.studio_trends_settings where location_id=${who.p_location_id}
  `;
  if (!settings) await db.call("studio_trends_set_enabled", { ...who, p_enabled: true, p_expected_version: 0 });
  const draft = await db.call<{ monitorId: string; version: number }>("studio_trends_monitor_save", {
    ...who, p_monitor_id: null, p_expected_version: null, p_channel_record_id: channelRecord,
    p_platform: "youtube", p_account_type: "youtube_channel", p_scope: scope,
    p_external_account_id: channel, p_connection_id: null, p_fields: fields,
    p_languages: null, p_markets: null, p_topics: null, p_cadence_minutes: 60, p_daily_call_budget: 3,
  });
  const result = await db.call<{ status: string }>("studio_trends_monitor_start", {
    ...who, p_monitor_id: draft.monitorId, p_expected_version: draft.version, p_connection_version: null,
    p_evidence_ids: evidence.map(entry => entry.id), p_operations: evidence.map(entry => entry.operation),
  });
  assert.equal(result.status, "active");
  return draft.monitorId;
}

const sideEffects = () => client!.$queryRaw`
  select (select count(*) from studio.studio_records) as sources,
    (select jsonb_agg(to_jsonb(j) order by j.id) from studio.studio_jobs j where j.kind <> 'studio.trends_monitor') as other_jobs,
    (select jsonb_agg(to_jsonb(s) order by s.id) from studio.studio_schedules s) as schedules,
    (select jsonb_agg(to_jsonb(s) order by s.schedule_id) from studio.studio_schedule_recurring s) as recurring_schedules
`;

dbTest("default switches leave both Locations off and the schedule sweep creates no Trends jobs", async () => {
  const schedule = "ca000000-0000-4000-8000-000000000001";
  await client!.$executeRaw`insert into studio.studio_schedules (location_id, id, preset_id, focus, interval_hours, daily_time, updated_by)
    values (${ESTIO.p_location_id}, ${schedule}::uuid, 'youtube-discovery', '', 24, '10:00', ${ESTIO.p_user})`;
  await client!.$executeRaw`insert into studio.studio_schedule_recurring
    (location_id, schedule_id, enabled, actor_app, authorized_by, schedule_version, selection, snapshot, next_run_at)
    values (${ESTIO.p_location_id}, ${schedule}::uuid, true, 'estio', ${ESTIO.p_user}, 1, '{}', '{}', now())`;
  const before = await sideEffects();
  const env = {};
  const optIn = combinedOptInSource(envOptInSource(env), studioOptInSource(db));
  assert.deepEqual(await optIn.read("estio", ESTIO.p_location_id), { enabled: false });
  assert.deepEqual(await optIn.read("substo", SUBSTO.p_location_id), { enabled: false });
  const result = await dispatchTrendsMonitors(db, { authority: authority(true, optIn), env, fetcher: noNetwork });
  assert.deepEqual([result.claimed, result.allowed, result.unconfirmed], [0, 0, 0]);
  assert.deepEqual(await sideEffects(), before);
});

dbTest("the production register cancels a real queued run before any provider call", async () => {
  const before = await sideEffects();
  await createMonitor(ESTIO, "b0000000-0000-4000-8000-000000000001", "UC" + "1".repeat(22));
  const result = await dispatchTrendsMonitors(db, { authority: authority(false), env: {}, fetcher: noNetwork });
  assert.deepEqual([result.claimed, result.denied, result.paused], [1, 1, 1]);
  assert.deepEqual(await queue.claim("t4-db", 1, 120), []);
  assert.deepEqual(await sideEffects(), before);
});

dbTest("one low-budget page uses project quota across apps and a lost commit reply does not cause a second read", async () => {
  const before = await sideEffects();
  const id = await createMonitor(ESTIO, "b0000000-0000-4000-8000-000000000002", YT_CHANNEL);
  await createMonitor(SUBSTO, "b0000000-0000-4000-8000-000000000201", "UC" + "c".repeat(22));
  const grants = authority(true);
  const caps = buildClaimCaps({ youtubeProjectDaily: 3 });
  const claim = await dispatchTrendsMonitors(db, { authority: grants, caps, env: {}, fetcher: noNetwork });
  assert.deepEqual([claim.claimed, claim.allowed, claim.skippedBudget], [1, 1, 1]);
  const [job] = await queue.claim("t4-db", 1, 120);
  assert.equal(job.payload.monitorId, id);
  const context = { workerId: "t4-db", signal: new AbortController().signal };
  let reads = 0;
  let dropReply = true;
  const unreliable: StudioDb = { ...db, async call<T>(fn: string, args?: Record<string, unknown>) {
    const result = await db.call<T>(fn, args);
    if (fn === "studio_trends_commit_page" && dropReply) {
      dropReply = false;
      throw new Error("Synthetic lost commit response");
    }
    return result;
  } };
  const handler = createTrendsMonitorHandler({
    db: unreliable, authority: grants, credentials: async () => ({ apiKey: YT_API_KEY }),
    async fetcher(input, init) {
      reads += 1;
      const request = new URL(input);
      assert.equal(request.hostname, "www.googleapis.com");
      assert.equal(init.method, "GET");
      return Response.json(request.pathname.endsWith("/playlistItems") ? ytPlaylist([video]) : { items: [ytVideo({ id: video, ageMs: 0 })] });
    },
  });
  await assert.rejects(handler(job, context), { code: "trends_commit_unconfirmed", retryable: true });
  assert.equal((await handler(job, context)).outcome, "already_committed");
  assert.equal(reads, 3);
  assert.equal(await queue.complete(job.id, context.workerId, {}, job.lease_token), true);
  const [data] = await client!.$queryRaw<Array<{ posts: bigint; observations: bigint; postEvidence: string; metricEvidence: string; calls: number; project: number }>>`
    select
      (select count(*) from studio.studio_trends_contenders where external_id=${video}) posts,
      (select count(*) from studio.studio_trends_observations where monitor_id=${id}::uuid) observations,
      (select evidence_id from studio.studio_trends_contenders where external_id=${video}) "postEvidence",
      (select evidence_id from studio.studio_trends_observations where monitor_id=${id}::uuid limit 1) "metricEvidence",
      (select calls_used from studio.studio_trends_monitor_runs where job_id=${job.id}::uuid) calls,
      (select units from studio.studio_trends_app_usage where budget_key='global:youtube_project' and day=(now() at time zone 'America/Los_Angeles')::date) project
  `;
  assert.deepEqual([data.posts, data.observations, data.calls, data.project], [BigInt(1), BigInt(3), 3, 3]);
  assert.equal(data.postEvidence, evidence.find(e => e.operation === "post.read_public_metadata")?.id);
  assert.equal(data.metricEvidence, evidence.find(e => e.operation === "post.read_public_metrics")?.id);
  assert.deepEqual(await sideEffects(), before);
});

dbTest("a verified WebSub callback stores one notification and never creates source or processing work", async () => {
  const before = await sideEffects();
  const env = {
    STUDIO_TRENDS_YOUTUBE_WEBSUB: "1", STUDIO_TRENDS_WEBSUB_ORIGIN: "https://trends.example.test",
    STUDIO_SECRETS_KEY: randomBytes(32).toString("base64"), YOUTUBE_DATA_API_KEY: YT_API_KEY,
  };
  const webhook = createYoutubeTrendsWebhook({ db, env });
  let push: Request | undefined;
  const output = await reconcileYoutubeSubscriptions({
    db, authority: authority(true), env,
    fetcher: async (target, init) => {
      assert.equal(String(target), "https://pubsubhubbub.appspot.com/subscribe");
      const form = new URLSearchParams(String(init?.body));
      const topic = form.get("hub.topic")!;
      const challenge = new URL(form.get("hub.callback")!);
      for (const [k, v] of Object.entries({ "hub.mode": "subscribe", "hub.topic": topic, "hub.challenge": "ok", "hub.lease_seconds": "432000" }))
        challenge.searchParams.set(k, v);
      assert.equal(await (await webhook.GET(new Request(challenge))).text(), "ok");
      if (topic.endsWith(YT_CHANNEL)) {
        const body = `<feed><entry><yt:videoId>${video}</yt:videoId><yt:channelId>${YT_CHANNEL}</yt:channelId><updated>${new Date().toISOString()}</updated></entry></feed>`;
        const signature = createHmac("sha1", form.get("hub.secret")!).update(body).digest("hex");
        push = new Request(form.get("hub.callback")!, { method: "POST", body, headers: { "X-Hub-Signature": `sha1=${signature}` } });
      }
      return new Response(null, { status: 202 });
    },
  });
  assert.ok(output.subscribed > 0);
  assert.ok(push);
  const postsBefore = await client!.$queryRaw`select count(*) from studio.studio_trends_contenders`;
  assert.equal((await webhook.POST(push.clone())).status, 204);
  assert.equal((await webhook.POST(push)).status, 204);
  assert.deepEqual(await client!.$queryRaw`select count(*) from studio.studio_trends_contenders`, postsBefore);
  assert.deepEqual(await client!.$queryRaw`select count(*) from studio.studio_trends_notifications`, [{ count: BigInt(1) }]);
  assert.deepEqual(await sideEffects(), before);
});
