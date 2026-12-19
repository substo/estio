import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../db";
import { prismaActorSource } from "../actor";
import { createTrendsAuthority } from "../authority";
import { FIXTURE_REGISTER } from "../monitoring/test-support";
import { studioOptInSource } from "../opt-in";
import { createRankingPatternScanReader, readTrendsRankingPatternScan, type RankingEvidenceAccess } from "./evidence";
import { createRankingPatternService, type RankingPatternSplitCommand } from "./patterns-service";
import { createRankingPatternSplitHandler } from "./patterns-route";
import { evaluateRankingPatterns } from "./patterns";
import { rankingTimestamp } from "./time";

const rawUrl = process.env.STUDIO_TEST_DATABASE_URL;
function localUrl(raw: string, user: string) {
  const local = new URL(raw);
  assert.equal(local.hostname, "localhost");
  assert.equal(local.port, process.env.STUDIO_TEST_PORT);
  assert.equal(local.pathname, "/trends_service");
  assert.match(local.searchParams.get("host") ?? "", /^\/.*\/estio-trends-monitor\.[^/]+\/socket$/);
  for (const key of ["DATABASE_URL", "DIRECT_URL"]) assert.equal(process.env[key], raw);
  assert.equal(process.env.LC_ALL, "C");
  local.username = user;
  return local.href;
}

const owner = rawUrl ? new PrismaClient({ datasources: { db: { url: localUrl(rawUrl, "studio_test") } } }) : null;
const runtime = rawUrl ? new PrismaClient({ datasources: { db: { url: localUrl(rawUrl, "estio_app") } } }) : null;
const db = createStudioDb(runtime!);
const dbTest = rawUrl ? test : test.skip;

const MEMBER = { app: "estio", locationId: "mon-est-a", userId: "mn_member_a" } as const;
const SUBSTO = { app: "substo", locationId: "mon-sub-a", userId: "mn_sub_admin" } as const;
const METRICS = "youtube.youtube_channel.rival_public.post.read_public_metrics.api_hosted";
const META = "youtube.youtube_channel.rival_public.post.read_public_metadata.api_hosted";
const SCHEDULE = "youtube.youtube_channel.rival_public.monitor.schedule.api_hosted";
const DEPLOYMENT = { read: async () => ({ enabled: true }) };
const register = FIXTURE_REGISTER.map(item => item.platform === "youtube" && item.operation === "score.derive"
  ? { ...item, allowedFields: [...item.allowedFields, "patterns"] } : item);

function makeScan(capabilities = register) {
  const authority = createTrendsAuthority({
    actors: prismaActorSource(runtime!, db), optIn: studioOptInSource(db), register: capabilities,
    connections: { load: async () => null },
  });
  return createRankingPatternScanReader({ db, authority, deploymentOptIn: DEPLOYMENT });
}

function service(store = db, access: RankingEvidenceAccess = MEMBER, isImpersonating = async () => false) {
  return createRankingPatternService({
    db: store, isImpersonating, scan: makeScan(), deploymentOptIn: DEPLOYMENT,
    getAccess: async locationId => ({
      access: { ...access, locationName: "Fixture", role: "MEMBER" },
      member: locationId === access.locationId, isAdmin: false, available: true, enabled: true, settingsVersion: 1,
    }),
  });
}

const clock = () => new Date().toISOString();
const current = async (access: RankingEvidenceAccess = MEMBER, asOf = clock()) => {
  const result = await makeScan()(access, asOf);
  assert.ok(result.ok);
  return result.observations;
};

const snapshot = () => owner!.$queryRaw`
  SELECT c.id, c.external_id, c.updated_at::text, o.id::text AS observation, o.value::text, m.fields
  FROM studio.studio_trends_contenders c
  JOIN studio.studio_trends_observations o ON o.location_id=c.location_id AND o.contender_id=c.id
  JOIN studio.studio_trends_ranking_metadata m ON m.location_id=o.location_id AND m.run_id=o.run_id AND m.contender_id=c.id
  ORDER BY c.id, o.id`;

const splitCount = async () => (await owner!.$queryRaw<Array<{ count: number }>>`
  SELECT count(*)::int AS count FROM studio.studio_trends_pattern_splits`)[0].count;

function good<T>(result: { ok: true; data: T } | { ok: false; error: unknown }): T {
  assert.ok(result.ok, JSON.stringify(result));
  return result.data;
}

async function displayed() {
  const asOf = clock();
  const ranking = good(await service().evaluate(MEMBER, await current(MEMBER, asOf), { asOf, evidenceValidationAt: clock() }));
  assert.ok(ranking.patterns[0]);
  return ranking.patterns[0];
}

function command(pattern: Awaited<ReturnType<typeof displayed>>, index = 0, key = 1): RankingPatternSplitCommand {
  return {
    action: "split", patternId: pattern.id, asOf: pattern.window.endInclusive,
    contenderId: pattern.posts[index].contenderId, idempotencyKey: "70000000-0000-4000-8000-" + String(key).padStart(12, "0"),
  };
}

before(async () => {
  if (!owner || !runtime) return;
  const [marker] = await runtime.$queryRaw<Array<{ port: number; role: string; local: boolean }>>`
    SELECT port, current_user::text AS role, inet_server_addr() IS NULL AS local FROM public.estio_disposable_marker`;
  assert.deepEqual(marker, { port: Number(process.env.STUDIO_TEST_PORT), role: "estio_app", local: true });
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_settings(location_id,app,enabled,updated_by_clerk_user_id)
    VALUES ('mon-est-a','estio',true,'mn_admin_a'),('mon-sub-a','substo',true,'mn_sub_admin')`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_monitors(location_id,id,app,channel_record_id,platform,account_type,scope,external_account_id,
      status,consent_version,connection_id,fields,started_by,created_by,created_at,next_run_at)
    SELECT 'mon-est-a',md5('pattern-monitor'||n)::uuid,'estio',
      ('b0000000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,
      'youtube','youtube_channel','rival_public','UC'||lpad(n::text,22,'a'),'active',1,NULL,
      ARRAY['id','publishedAt','viewCount','title','channelId','liveBroadcastContent'],'mn_admin_a','mn_admin_a',now()-interval '2 days',now()
    FROM generate_series(1,5) n
    UNION ALL SELECT 'mon-sub-a',md5('pattern-monitor6')::uuid,'substo','b0000000-0000-4000-8000-000000000201'::uuid,
      'youtube','youtube_channel','rival_public','UC'||repeat('c',22),'active',1,NULL,
      ARRAY['id','publishedAt','viewCount','title','channelId','liveBroadcastContent'],'mn_sub_admin','mn_sub_admin',now()-interval '2 days',now()`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_monitor_consents(location_id,monitor_id,version,granted_by,granted_at,
      fields,evidence_ids,operations,route,daily_call_budget,connection_id,connection_version)
    SELECT location_id,id,1,created_by,now()-interval '1 day',fields,
      ARRAY[${METRICS},${META},${SCHEDULE}],ARRAY['post.read_public_metrics','post.read_public_metadata','monitor.schedule'],
      route,daily_call_budget,NULL,NULL FROM studio.studio_trends_monitors`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_monitor_runs(location_id,id,monitor_id,mode,status,consent_version,
      connection_id,connection_version,budget_day,budget_keys,reserved_units,created_at,finished_at)
    SELECT location_id,md5('pattern-run'||id)::uuid,id,'observe','committed',1,NULL,NULL,
      current_date,'[]',0,now()-interval '2 hours',now()-interval '50 minutes' FROM studio.studio_trends_monitors`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_contenders(location_id,id,app,platform,link_kind,canonical_url,external_id,
      format,author,provenance,evidence_id,created_by_clerk_user_id,created_at)
    SELECT location_id,md5('pattern-post'||id)::uuid,app,'youtube','post','https://test.invalid/'||id,left(id::text,11),
      'unknown','Shared display name','scheduled_monitor',${META},created_by,now()-interval '2 hours'
    FROM studio.studio_trends_monitors`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_origins(location_id,contender_id,origin,monitor_id,submitted_url,actor,created_at)
    SELECT c.location_id,c.id,'monitor',m.id,c.canonical_url,m.created_by,now()-interval '2 hours'
    FROM studio.studio_trends_monitors m
    JOIN studio.studio_trends_contenders c ON c.location_id=m.location_id AND c.id=md5('pattern-post'||m.id)::uuid`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_observations(location_id,contender_id,monitor_id,run_id,metric,definition,precision,state,value,
      observed_at,published_at,age_seconds,checkpoint_hours,is_backfill,evidence_id,connection_version,consent_version,delete_by)
    SELECT o.location_id,o.contender_id,o.monitor_id,r.id,'views','youtube.viewCount.v1','exact','observed',500,
      r.finished_at-interval '10 minutes',r.finished_at-interval '70 minutes',3600,1,false,${METRICS},NULL,1,now()+interval '1 day'
    FROM studio.studio_trends_origins o
    JOIN studio.studio_trends_monitor_runs r ON r.location_id=o.location_id AND o.monitor_id=r.monitor_id`;
  await owner.$executeRaw`
    INSERT INTO studio.studio_trends_ranking_metadata(location_id,run_id,contender_id,operation,evidence_id,observed_at,available_at,delete_by,fields)
    SELECT o.location_id,o.run_id,o.contender_id,'post.read_public_metadata',${META},o.observed_at,r.finished_at,now()+interval '12 hours',
      jsonb_build_object('channelId',m.external_account_id,'liveBroadcastContent','live','title','Fixture topic #openhouse')
    FROM studio.studio_trends_observations o
    JOIN studio.studio_trends_monitors m ON m.location_id=o.location_id AND m.id=o.monitor_id
    JOIN studio.studio_trends_monitor_runs r ON r.location_id=o.location_id AND r.id=o.run_id`;
});

after(async () => { await Promise.all([owner?.$disconnect(), runtime?.$disconnect()]); });

dbTest("pattern permission and private SQL reads keep the apps and members isolated", async () => {
  assert.deepEqual(await readTrendsRankingPatternScan(MEMBER, clock()), { ok: false, reason: "unavailable" });
  const denied = await makeScan([...FIXTURE_REGISTER])(MEMBER, clock());
  assert.ok(denied.ok && denied.observations.length === 5);
  assert.ok(denied.observations.every(row => row.patternPermission === undefined));
  const result = await displayed();
  assert.equal(result.creatorCount, 5);
  assert.equal(result.kind, "new_pattern");
  const substoRows = await current(SUBSTO);
  assert.equal(substoRows.length, 1);
  assert.equal(substoRows[0].patternPermission?.app, SUBSTO.app);
  assert.equal(substoRows[0].patternPermission?.locationId, SUBSTO.locationId);
  assert.deepEqual(evaluateRankingPatterns(substoRows, {
    access: SUBSTO, asOf: clock(), evidenceValidationAt: clock(),
  }).patterns, []);
  for (const bad of [{ ...MEMBER, app: "substo" as const }, { ...MEMBER, userId: "mn_platform" }, { ...MEMBER, locationId: "mon-est-b" }]) {
    assert.deepEqual(await makeScan()(bad, clock()), { ok: false, reason: "unavailable" });
    await assert.rejects(db.call("studio_trends_read_pattern_splits", {
      p_location_id: bad.locationId, p_app: bad.app, p_user: bad.userId, p_as_of: clock(),
    }), { code: "42501" });
  }

  const acl = await owner!.$queryRaw<Array<{ permitted: boolean; blocked: boolean; public: boolean }>>`
    SELECT has_function_privilege('estio_app',p.oid,'EXECUTE') AS permitted,
      NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
        AND has_function_privilege(oid,p.oid,'EXECUTE')) AS blocked,
      EXISTS(SELECT 1 FROM aclexplode(p.proacl) WHERE grantee=0 AND privilege_type='EXECUTE') AS public
    FROM pg_proc p WHERE p.proname IN ('studio_trends_read_pattern_splits','studio_trends_pattern_split_receipt','studio_trends_split_pattern')`;
  assert.deepEqual(acl, Array.from({ length: 3 }, () => ({ permitted: true, blocked: true, public: false })));
  await assert.rejects(runtime!.$queryRaw`SELECT * FROM studio.studio_trends_pattern_splits`, /permission denied/);
  const fields = await owner!.$queryRaw<Array<{ column_name: string }>>`
    SELECT column_name FROM information_schema.columns WHERE table_schema='studio' AND table_name='studio_trends_pattern_splits'`;
  assert.deepEqual(fields.map(field => field.column_name).sort(), [
    "actor_user_id", "app", "contender_id", "decided_at", "event_as_of", "id", "location_id", "pattern_id", "request_key",
  ]);
});

dbTest("split requests recheck deployed gates, strict input, impersonation, and fresh SQL permission", async () => {
  const shown = await displayed();
  const input = command(shown);
  const handler = createRankingPatternSplitHandler(service());
  const request = (origin: string, payload: unknown) => new Request("https://estio.co/api/studio/trends/patterns/split", {
    method: "POST", headers: { origin, host: "estio.co" }, body: JSON.stringify(payload),
  });
  assert.equal((await handler(request("https://unrelated.test", input), MEMBER.locationId)).status, 403);
  assert.equal((await handler(request("https://estio.co", { ...input, locationId: "mon-est-b" }), MEMBER.locationId)).status, 400);
  const acting = createRankingPatternSplitHandler(service(db, MEMBER, async () => true));
  assert.equal((await acting(request("https://estio.co", input), MEMBER.locationId)).status, 403);
  assert.equal((await service(db, SUBSTO).split(SUBSTO.locationId, input)).ok, false);

  await owner!.$executeRaw`UPDATE studio.studio_trends_settings SET enabled=false WHERE location_id='mon-est-a'`;
  try {
    assert.deepEqual(await service().split(MEMBER.locationId, input), {
      ok: false, error: { status: 403, code: "trends_disabled", message: "Trends is turned off for this Location." },
    });
  } finally {
    await owner!.$executeRaw`UPDATE studio.studio_trends_settings SET enabled=true WHERE location_id='mon-est-a'`;
  }
  for (const change of ["expire", "correct", "revoke"] as const) {
    let attemptedWrite = false;
    const intercept = { ...db, async call<T>(fn: string, args?: Record<string, unknown>) {
      if (fn !== "studio_trends_split_pattern") return db.call<T>(fn, args);
      attemptedWrite = true;
      if (change === "revoke") {
        await owner!.$executeRaw`UPDATE studio.studio_trends_monitor_consents s SET revoked_at=now(),revoked_by='mn_admin_a'
          FROM studio.studio_trends_origins o WHERE o.monitor_id=s.monitor_id AND o.contender_id=${input.contenderId}::uuid`;
      } else if (change === "expire") {
        await owner!.$executeRaw`UPDATE studio.studio_trends_ranking_metadata SET delete_by=available_at+interval '1 microsecond'
          WHERE contender_id=${input.contenderId}::uuid`;
      } else {
        await owner!.$executeRaw`UPDATE studio.studio_trends_ranking_metadata SET fields=fields||'{"title":"Topic correction"}'::jsonb
          WHERE contender_id=${input.contenderId}::uuid`;
      }
      try {
        return await db.call<T>(fn, args);
      } finally {
        if (change !== "revoke") {
          await owner!.$executeRaw`UPDATE studio.studio_trends_ranking_metadata SET delete_by=now()+interval '12 hours',
            fields=fields||'{"title":"Fixture topic #openhouse"}'::jsonb WHERE contender_id=${input.contenderId}::uuid`;
        }
      }
    } };
    const result = await service(intercept).split(MEMBER.locationId, input);
    assert.ok(attemptedWrite);
    assert.ok(!result.ok);
    assert.equal(result.error.code, "conflict");
    assert.equal(await splitCount(), 0);
  }
});

dbTest("a member's split is idempotent and replay preserves the event before it and the raw records", async () => {
  const shown = await displayed();
  const input = command(shown);
  const original = await snapshot();
  let firstReceipt: Awaited<ReturnType<ReturnType<typeof service>["split"]>> | undefined;
  const delayed = { ...db, async call<T>(fn: string, args?: Record<string, unknown>) {
    const result = await db.call<T>(fn, args);
    if (fn === "studio_trends_pattern_split_receipt" && !firstReceipt) {
      assert.equal(result, null);
      firstReceipt = await service().split(MEMBER.locationId, input);
    }
    return result;
  } };
  const retried = good(await service(delayed).split(MEMBER.locationId, input));
  assert.ok(firstReceipt);
  const receipt = good(firstReceipt).split;
  assert.deepEqual(retried.split, receipt);
  assert.deepEqual(good(await service().split(MEMBER.locationId, input)).split, receipt);
  assert.equal(await splitCount(), 1);
  assert.equal(receipt.contenderId, input.contenderId);
  assert.equal(rankingTimestamp(receipt.asOf), rankingTimestamp(input.asOf));
  assert.equal(receipt.idempotencyKey, input.idempotencyKey);
  const reuse = await service().split(MEMBER.locationId, { ...input, contenderId: shown.posts[1].contenderId });
  assert.ok(!reuse.ok);
  assert.equal(reuse.error.code, "request_key_reused");
  const history = good(await service().evaluate(MEMBER, await current(MEMBER, input.asOf), {
    asOf: input.asOf, evidenceValidationAt: clock(),
  }));
  assert.equal(history.patterns[0].creatorCount, 4);
  const live = await displayed();
  assert.equal(live.creatorCount, 3);
  assert.ok(!live.posts.some(post => post.contenderId === input.contenderId));
  assert.deepEqual(await snapshot(), original);
});

dbTest("simultaneous judgments cannot both write against the old event", { timeout: 5000 }, async () => {
  const shown = await displayed();
  let writers = 0;
  let proceed!: () => void;
  const ready = new Promise<void>(resolve => { proceed = resolve; });
  const intercept = { ...db, async call<T>(fn: string, args?: Record<string, unknown>) {
    if (fn === "studio_trends_split_pattern") {
      if (++writers === 2) proceed();
      await ready;
    }
    return db.call<T>(fn, args);
  } };
  const results = await Promise.all([service(intercept).split(MEMBER.locationId, command(shown, 0, 2)),
    service(intercept).split(MEMBER.locationId, command(shown, 1, 3))]);
  assert.equal(writers, 2);
  assert.equal(results.filter(result => result.ok).length, 1);
  const conflict = results.find(result => !result.ok);
  assert.ok(conflict && !conflict.ok);
  assert.equal(conflict.error.code, "conflict");
  assert.equal(await splitCount(), 2);
});
