import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../db";
import type { StudioJob } from "../worker/queue";
import type { ProcessingConfirmation, ProcessingPlanInput } from "./processing-policy";

const testUrl = process.env.STUDIO_TEST_DATABASE_URL;
function localUrl(raw: string, role: string) {
  const url = new URL(raw);
  assert.equal(url.username, role);
  assert.equal(url.hostname, "localhost");
  assert.equal(url.port, "55527");
  assert.equal(url.pathname, "/postgres");
  assert.match(url.searchParams.get("host") ?? "", /^\/tmp\/estio-t5\.[^/]+\/full\/socket$/);
  assert.equal(process.env.DATABASE_URL, testUrl);
  assert.equal(process.env.DIRECT_URL, testUrl);
  assert.equal(process.env.LC_ALL, "C");
  return raw;
}
const runtime = testUrl ? new PrismaClient({ datasources: { db: { url: localUrl(testUrl, "estio_app") } } }) : null;
const fixture = testUrl ? new PrismaClient({ datasources: { db: { url: localUrl(process.env.STUDIO_TEST_FIXTURE_DATABASE_URL!, "studio_test") } } }) : null;
const db = runtime ? createStudioDb(runtime) : null;
const dbTest = db ? test : test.skip;
const mac = (n: number) => `d0000000-0000-4000-8000-00000000000${n}`;
const estio = { p_location_id: "tp-est", p_app: "estio", p_user: "tp_owner" };
const substo = { p_location_id: "tp-sub", p_app: "substo", p_user: "tp_owner" };
const teammate = { ...estio, p_user: "tp_teammate" };
type Principal = typeof estio;
type Target = Principal & { p_contender_id: string; p_expected_version: number };
const body = { workerId: "t5-test-mac", limit: 1, leaseSeconds: 100, summaryReady: true, trendsProcessingAllowed: true };
const transcript = "A synthetic transcript from an authorized source.";
const result = { summary: "A fixture summary.", provider: "codex", model: "native-default" };

before(async () => {
  if (!runtime) return;
  const [proof] = await runtime.$queryRaw<Array<{ role: string; marker: string }>>`
    select current_user::text as role, test as marker from public.estio_t5_disposable_marker`;
  assert.deepEqual(proof, { role: "estio_app", marker: "trends-processing" });
});
after(async () => { await Promise.all([fixture?.$disconnect(), runtime?.$disconnect()]); });

async function contender(slug: string, principal = estio, type = "post", platform = "instagram"): Promise<Target> {
  const url = platform === "youtube" ? `https://www.youtube.com/watch?v=${slug}`
    : type === "post" ? `https://www.instagram.com/reel/${slug}/` : `https://www.instagram.com/${slug}/`;
  const item = await db!.call<{ contenderId: string; version: number }>("studio_trends_submit_link", {
    ...principal, p_request_key: randomUUID(), p_origin: "paste", p_platform: platform, p_link_kind: type,
    p_external_id: type === "post" ? slug : null, p_canonical_url: url, p_submitted_url: url, p_format: type === "post" ? "reel" : "unknown",
    p_author: null, p_evidence_id: "fixture-manual-link", p_topic: null, p_language: null, p_market: null,
  });
  return { ...principal, p_contender_id: item.contenderId, p_expected_version: item.version };
}
const plan = ({ p_expected_version: _version, ...target }: Target) => db!.call<ProcessingPlanInput>("studio_trends_processing_plan", target);
const importLink = (target: Target) => db!.call<{ recordId: string; version: number }>("studio_trends_import_link", target);
const paste = (target: Target, n = 1) => ({
  ...target, p_request_id: randomUUID(), p_record_id: null, p_record_version: null, p_evidence_version: null, p_transcript: transcript,
  p_device_id: mac(n), p_route_kind: "device_codex", p_model: null, p_confirm_rights: true,
});
const confirm = (args: Record<string, unknown>) => db!.call<ProcessingConfirmation>("studio_trends_confirm_processing", args);
const deviceArgs = (n: number, extra: Record<string, unknown> = {}) => ({
  p_token_hash: String(n).repeat(64), p_app: n === 4 ? "substo" : "estio",
  p_body: { ...body, ...extra }, p_estio_authorized_by: n === 3 ? "tp_teammate" : n === 4 ? null : "tp_owner",
  p_observed: null,
});
const command = <T>(operation: string, n: number, extra: Record<string, unknown> = {}) => db!.call<T>("studio_priority_device_command", {
  ...deviceArgs(n, extra), p_operation: operation,
});
const claim = async (n = 1, extra: Record<string, unknown> = {}) => (await db!.call<{ jobs: StudioJob[] }>(
  "studio_claim_scheduled_device", deviceArgs(n, { resourceMode: "normal", ...extra }))).jobs;
const lease = (job: StudioJob) => ({ jobId: job.id, leaseToken: job.lease_token });
const record = async (recordId: string) => (await fixture!.$queryRaw<Array<{
  title: string; payload: Record<string, unknown>; version: number; approved: boolean;
}>>`select title,payload,version::int,approved from studio.studio_records where id=${recordId}::uuid`)[0];
const countJobs = async () => (await fixture!.$queryRaw<[{ n: number }]>`
  select count(*)::int as n from studio.studio_jobs where location_id like 'tp-%'`)[0].n;
const fresh = (n: number) => fixture!.$executeRaw`update studio.studio_devices set seen_at=clock_timestamp() where id=${mac(n)}::uuid`;
const evidenceEdit = (recordId: string, text: string) => fixture!.$executeRaw`
  update studio.studio_records set payload=jsonb_set(payload,'{transcript}',to_jsonb(${text}::text)),version=version+1 where id=${recordId}::uuid`;

dbTest("preview, denied confirmation and link import create no job or Knowledge intake", async () => {
  const target = await contender("linkFixture");
  const jobs = await countJobs();
  const view = await plan(target);
  assert.equal(view.source, null);
  assert.equal(view.post, true);
  assert.ok(view.routes.some(route => route.deviceId === mac(1) && route.readiness === "ready"));
  assert.ok(!view.routes.some(route => route.deviceId === mac(3) || route.deviceId === mac(4) || route.deviceId === mac(5)));
  await assert.rejects(confirm({ ...paste(target), p_confirm_rights: false }), { code: "22023" });
  await assert.rejects(confirm({ ...paste(target), p_route_kind: "openai_key" }), { code: "22023" });
  await assert.rejects(confirm(paste(target, 3)), { code: "TP003" });
  await assert.rejects(confirm(paste(target, 4)), { code: "TP003" });
  await assert.rejects(plan({ ...target, p_location_id: substo.p_location_id, p_app: substo.p_app }), { code: "P0002" });
  await assert.rejects(plan({ ...target, p_app: "substo" }), { code: "42501" });
  await assert.rejects(plan({ ...target, p_user: "not-a-member" }), { code: "42501" });
  const profile = await contender("profileFixture", estio, "profile");
  assert.equal((await plan(profile)).post, false);
  await assert.rejects(confirm(paste(profile)), { code: "TP001" });
  assert.equal((await plan(target)).source, null);
  const link = await importLink(target);
  assert.equal((await record(link.recordId)).payload.linkOnly, true);
  assert.equal((await plan(target)).source?.evidenceVersion, null);
  assert.equal(await countJobs(), jobs);
  await assert.rejects(db!.call("studio_trends_processing_view", { p_job: null }), { code: "42501" });
  const [rights] = await runtime!.$queryRaw<[{ read: boolean; write: boolean }]>`
    select has_table_privilege('studio.studio_trends_processing_receipts','SELECT') as read,
      has_table_privilege('studio.studio_trends_processing_receipts','INSERT') as write`;
  assert.deepEqual(rights, { read: false, write: false });
});

dbTest("concurrent confirmation creates one source and intent, then the selected offline Mac resumes one leased job", async () => {
  const target = await contender("offlineFixture");
  await fixture!.$executeRaw`
    update studio.studio_devices set seen_at=clock_timestamp()-interval '10 minutes' where id=${mac(1)}::uuid`;
  const spec = paste(target);
  const jobs = await countJobs();
  assert.equal((await plan(target)).routes.find(route => route.deviceId === mac(1))?.readiness, "mac_offline");
  const [a, b] = await Promise.all([confirm(spec), confirm(spec)]);
  assert.equal(a.recordId, b.recordId);
  assert.equal(a.intent.jobId, b.intent.jobId);
  assert.equal(a.intent.state, "waiting_for_mac");
  assert.equal(await countJobs(), jobs+1);
  assert.equal((await record(a.recordId)).payload.transcript, transcript);
  await assert.rejects(confirm({ ...spec, p_transcript: "Different evidence" }), { code: "23505" });
  assert.equal((await plan({ ...target, ...teammate })).intent, null);
  const otherPlan = await plan({ ...target, ...teammate });
  await assert.rejects(confirm({ ...paste({ ...target, ...teammate }, 3),
    p_expected_version: otherPlan.expectedVersion, p_record_id: a.recordId, p_record_version: otherPlan.source?.recordVersion,
    p_transcript: null, p_evidence_version: otherPlan.source?.evidenceVersion,
  }), { code: "TP005" });
  assert.deepEqual(await claim(2), []);
  await fresh(1);
  assert.deepEqual(await claim(1, { trendsProcessingAllowed: false }), []);
  assert.deepEqual(await db!.call("studio_claim_jobs", { p_worker_id: "t5-hosted", p_limit: 1, p_lease_seconds: 100 }), []);
  const claims = (await Promise.all([claim(), claim()])).flat();
  assert.equal(claims.length, 1);
  const [job] = claims;
  assert.equal(job.id, a.intent.jobId);
  assert.equal(job.payload.transcript, transcript);
  assert.equal(job.payload.description, "");
  assert.deepEqual(job.route, { requested: a.intent.selectedRoute, candidates: [a.intent.selectedRoute] });
  const [persisted] = await fixture!.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
    select payload from studio.studio_jobs where id=${job.id}::uuid`;
  assert.equal(persisted.payload.transcript, undefined);
  const { p_observed: _observed, ...identity } = deviceArgs(1, { ...lease(job), result });
  await assert.rejects(db!.call("studio_device_command", { ...identity, p_operation: "complete" }), { code: "42501" });
  await assert.rejects(command("complete", 1, { ...lease(job), result: { ...result, provider: "claude" } }), { code: "22023" });
  assert.equal(await command("complete", 1, { ...lease(job), result }), true);
  assert.equal((await record(a.recordId)).payload.aiSummary, result.summary);
  assert.equal((await record(a.recordId)).payload.summaryBasis, "transcript");
  assert.equal((await record(a.recordId)).approved, false);
  assert.equal((await plan(target)).intent?.state, "ready");
  assert.equal((await confirm(spec)).intent.state, "ready");
  const [knowledge] = await fixture!.$queryRaw<[{ n: number }]>`
    select count(*)::int as n from studio.studio_knowledge_statement_heads where location_id='tp-est'`;
  assert.equal(knowledge.n, 0);
});

dbTest("concurrent team confirmations of a saved alias preserve its title, notes and one actor's authority", async () => {
  const target = await contender("savedAliasFixture");
  const url = "https://www.instagram.com/reel/savedAliasFixture/";
  const recordId = randomUUID();
  await db!.call("studio_save_record", { p_location_id: estio.p_location_id, p_record_id: recordId, p_kind: "reference",
    p_title: "An edited title", p_payload_patch: { url, notes: "Human notes", description: "Do not send this", transcript },
    p_expected_version: 0, p_clerk_user_id: estio.p_user });
  const preview = await plan(target);
  assert.equal(preview.source?.recordId, recordId);
  const selected = { p_record_id: recordId, p_record_version: preview.source?.recordVersion, p_evidence_version: preview.source?.evidenceVersion, p_transcript: null };
  const jobs = await countJobs();
  const confirmations = await Promise.allSettled([
    confirm({ ...paste(target), ...selected }),
    confirm({ ...paste({ ...target, ...teammate }, 3), ...selected }),
  ]);
  assert.equal(confirmations.filter(outcome => outcome.status === "fulfilled").length, 1);
  assert.equal(await countJobs(), jobs+1);
  const first = confirmations[0].status === "fulfilled";
  const [job] = await claim(first ? 1 : 3);
  assert.equal(job.payload.transcript, transcript);
  assert.equal(job.payload.description, "");
  assert.equal(await command("complete", first ? 1 : 3, { ...lease(job), result }), true);
  const stored = await record(recordId);
  assert.equal(stored.title, "An edited title");
  assert.equal(stored.payload.notes, "Human notes");
  assert.equal(stored.payload.description, "Do not send this");

  // A second contender can have the same Library match. A lost reply to that separate
  // confirmation must replay the original intent even after the alias review advances.
  const ownerTarget = first ? estio : teammate;
  const alias = await contender("aSecondAlias", ownerTarget);
  await fixture!.$executeRaw`delete from studio.studio_trends_contender_aliases
    where location_id=${estio.p_location_id} and alias_url=${url}`;
  await fixture!.$executeRaw`insert into studio.studio_trends_contender_aliases(location_id,alias_url,contender_id)
    values (${estio.p_location_id},${url},${alias.p_contender_id}::uuid)`;
  const aliasPreview = await plan(alias);
  assert.equal(aliasPreview.source?.recordId, recordId);
  const aliasSpec = { ...paste(alias, first ? 1 : 3), p_record_id: recordId, p_record_version: aliasPreview.source?.recordVersion,
    p_evidence_version: aliasPreview.source?.evidenceVersion, p_transcript: null };
  const aliasLink = await confirm(aliasSpec);
  assert.equal(aliasLink.intent.jobId, job.id);
  assert.equal((await confirm(aliasSpec)).intent.jobId, job.id);
  assert.equal(await countJobs(), jobs+1);
});

dbTest("evidence changes before dispatch or during a lease preserve the source and reject stale publication", async () => {
  const old = await contender("changedBefore");
  const before = await confirm(paste(old));
  await evidenceEdit(before.recordId, "A new transcript before claim.");
  assert.deepEqual(await claim(), []);
  assert.equal((await plan(old)).intent?.reason, "evidence_changed");
  assert.equal((await record(before.recordId)).payload.aiSummary, undefined);

  const target = await contender("changedDuring", substo);
  const saved = await confirm(paste(target, 4));
  const [job] = await claim(4);
  assert.equal(job.id, saved.intent.jobId);
  const completion = await fixture!.$transaction(async tx => {
    await tx.$executeRaw`update studio.studio_records set payload=payload||'{"transcript":"New evidence during lease."}',
      version=version+1 where id=${saved.recordId}::uuid`;
    // Submit completion against the writer's locked source. Await it after the edit commits.
    return { finish: command("complete", 4, { ...lease(job), result }) };
  });
  assert.equal(await completion.finish, false);
  assert.equal((await plan(target)).intent?.state, "stopped");
  assert.equal((await record(saved.recordId)).payload.aiSummary, undefined);
  const preview = await plan(target);
  const next = await confirm({ ...paste({ ...target, p_expected_version: preview.expectedVersion }, 4),
    p_transcript: null, p_record_id: saved.recordId, p_record_version: preview.source?.recordVersion, p_evidence_version: preview.source?.evidenceVersion });
  assert.notEqual(next.intent.jobId, saved.intent.jobId);
  const [newJob] = await claim(4);
  assert.equal(newJob.payload.transcript, "New evidence during lease.");
  assert.equal(await command("complete", 4, { ...lease(newJob), result }), true);
});

dbTest("capacity waits preserve the same job; transport loss, feature-off and membership loss cannot publish", async () => {
  const target = await contender("capacityFixture");
  const saved = await confirm(paste(target));
  const [job] = await claim();
  assert.equal(await command("fail", 1, { ...lease(job), failure: {
    code: "subscription_capacity", message: "Capacity wait.", retryable: true, retryAfterSeconds: 60,
  } }), "retry_scheduled");
  assert.equal((await plan(target)).intent?.state, "waiting_for_subscription");
  await fixture!.$executeRaw`update studio.studio_jobs set run_after=clock_timestamp() where id=${job.id}::uuid`;
  const [again] = await claim();
  assert.equal(again.id, saved.intent.jobId);
  assert.notEqual(again.lease_token, job.lease_token);
  assert.equal(await command("complete", 1, { ...lease(job), result }), false);
  assert.equal(await command("extend", 1, { ...lease(again), trendsProcessingAllowed: false }), false);
  assert.equal((await plan(target)).intent?.reason, "processing_disabled");

  const expiredTarget = await contender("expiredFixture");
  const expired = await confirm(paste(expiredTarget));
  const [expiredJob] = await claim();
  await fixture!.$executeRaw`update studio.studio_jobs set lease_expires_at=clock_timestamp()-interval '2 seconds'
    where id=${expiredJob.id}::uuid`;
  assert.equal((await plan(expiredTarget)).intent?.reason, "summary_execution_uncertain");
  assert.equal(await command("complete", 1, { ...lease(expiredJob), result }), false);
  assert.deepEqual(await claim(), []);
  assert.equal((await record(expired.recordId)).payload.aiSummary, undefined);

  const removedTarget = await contender("removedFixture", teammate);
  const removed = await confirm(paste(removedTarget, 3));
  const [removedJob] = await claim(3);
  await fixture!.$executeRaw`delete from public."UserLocationRole" where "userId"='estio:tp_teammate' and "locationId"='tp-est'`;
  await assert.rejects(plan(removedTarget), { code: "42501" });
  await fixture!.$queryRaw`select public.test_member('tp-est','tp_teammate','admin')::text`;
  assert.equal(await command("complete", 3, { ...lease(removedJob), result }), false);
  assert.equal((await record(removed.recordId)).payload.aiSummary, undefined);
  assert.equal((await plan(removedTarget)).intent?.reason, "authority_changed");
});

dbTest("the current transcript correction is the selected evidence, and a route change cannot substitute another provider", async () => {
  const target = await contender("fixtureYt01", estio, "post", "youtube");
  const linked = await importLink(target);
  const capture = randomUUID();
  await fixture!.$executeRaw`insert into studio.studio_video_transcriptions
    (id,location_id,record_id,video_id,origin,actor_app,actor_id,request_key,status,transcript_applied,visual_status)
    values (${capture}::uuid,'tp-est',${linked.recordId}::uuid,'fixtureYt01','paste','estio','tp_owner',${capture},'ready',true,'ready')`;
  await fixture!.$executeRaw`update studio.studio_records set payload=payload||jsonb_build_object(
    'transcript',${transcript}::text,'transcriptionId',${capture}::text,'transcriptOrigin','mac_local')
    where id=${linked.recordId}::uuid`;
  const before = await plan(target);
  const corrected = "The corrected fixture transcript." + "😀".repeat(12_000);
  await fixture!.$executeRaw`insert into studio.studio_transcript_correction_revisions
    (location_id,record_id,capture_id,source_capture_id,original_hash,changes,transcript,actor_id)
    values ('tp-est',${linked.recordId}::uuid,${capture}::uuid,${capture}::uuid,md5(${transcript}),'[]',${corrected},'tp_owner')`;
  const after = await plan(target);
  assert.notEqual(after.source?.evidenceVersion, before.source?.evidenceVersion);
  assert.equal((await record(linked.recordId)).payload.transcript, transcript);
  const saved = await confirm({
    ...paste({ ...target, p_expected_version: after.expectedVersion }), p_transcript: null, p_record_id: linked.recordId,
    p_record_version: after.source?.recordVersion, p_evidence_version: after.source?.evidenceVersion,
  });
  await fixture!.$executeRaw`insert into public.settings_documents (scope_type,scope_id,domain,payload) values
    ('LOCATION','tp-est','location.ai','{"aiRouting":{"chain":[{"kind":"device_claude"}]}}')`;
  assert.deepEqual(await claim(), []);
  assert.equal((await plan(target)).intent?.reason, "route_unavailable");
  await fixture!.$executeRaw`delete from public.settings_documents where scope_id='tp-est' and domain='location.ai'`;
  await fixture!.$executeRaw`update studio.studio_jobs set run_after=clock_timestamp() where id=${saved.intent.jobId}::uuid`;
  const [job] = await claim();
  assert.equal(job.id, saved.intent.jobId);
  assert.equal(job.payload.transcript, Array.from(corrected).slice(0, 10_000).join(""));
  assert.equal(await command("complete", 1, { ...lease(job), result }), true);
});

dbTest("direct Library summary still claims and publishes with the processing switch off", async () => {
  const target = await contender("directFixture");
  const linked = await importLink(target);
  await evidenceEdit(linked.recordId, transcript);
  await db!.call("studio_request_library_summary", {
    p_location_id: "tp-est", p_actor_app: "estio", p_clerk_user_id: "tp_owner", p_record_id: linked.recordId,
  });
  const [job] = await claim(1, { trendsProcessingAllowed: false });
  assert.ok(job);
  assert.equal(job.payload.trendsProcessing, undefined);
  assert.equal(job.payload.transcript, transcript);
  assert.equal(await command("complete", 1, { ...lease(job), result, trendsProcessingAllowed: false }), true);
  assert.equal((await record(linked.recordId)).payload.aiSummary, result.summary);
});
