import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { build } from "esbuild";
import { BuildForbidden } from "./project-access";
import { clarificationAnswer, describeClarification, purposeLine, routingClarification } from "./routing-clarification-api";
import { inspectionFixture } from "./routing-inspection.test.fixture";
import type { ClarificationReaders } from "./routing-outcome-choice";
import { routingPreviewRequest } from "./routing-owner-preview-api";
import { importVideo } from "./test-fixtures/library-routing.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const first = 'Keep chapters <b>as written</b> & preserve “Δ”.';
const other = "Send now / start work / approve memory";
const searchLine = "Find a source by the speaker’s name.";

test("browser contract accepts plain display text and a separate opaque answer only", async () => {
  const choice = randomUUID();
  const view = { advice: "outcome", choices: [{ choice, purpose: first }] };
  assert.deepEqual(routingClarification.parse(view), view);
  for (const extra of [{ talkId: "private" }, { send: true }, { purpose: other }, { choice: first }, { choice: 1 }])
    assert.equal(clarificationAnswer.safeParse({ choice, ...extra }).success, false);
  for (const patch of [{ choices: [] }, { choices: [...view.choices, ...view.choices] }, { approved: true },
    { explanation: "Send now" }, { advice: "suggest" }, { advice: "delivery" }])
    assert.equal(routingClarification.safeParse({ ...view, ...patch }).success, false);
  for (const text of ["", " ", " x", "x\ny", "a".repeat(161), "x\u202ey", "\ud800"])
    assert.equal(purposeLine.safeParse(text).success, false);
  const bundle = await build({ entryPoints: ["lib/build/routing-clarification-api.ts"], platform: "browser",
    bundle: true, format: "esm", write: false, metafile: true });
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|routing-(outcome-choice|inspection|preview)\.ts|talk-destination|store\.ts/);
});

test("one original owner clarifies one current Library request, offline", { skip: !bin, timeout: 90000 }, async t => {
  const { db, session, entry, event, fileUnder, search, talk, receipt, probes, forbidden, fixture, state, network, run }
    = await inspectionFixture(t, bin!);
  const { createRoutingClarification } = await import("./routing-outcome-choice");
  const { eventId } = event;
  const authorId = entry.actor.internalUserId;
  const time = new Date("2026-12-19T13:02:00.000Z");
  const second = { ...talk, id: "another-plan", threadId: "private-second" };
  const third = { ...talk, id: "third-plan", threadId: "private-third" };
  await db.buildTalk.update({ where: { id: talk.id }, data: { updatedAt: time } });
  await db.buildTalk.create({ data: { ...second, updatedAt: time } });

  // Independent test issuer. The owner explicitly confirms a description for
  // a known discussion. Neither the title nor saved note enters these proofs.
  function issue(rows: [typeof talk, string][] = [[talk, first], [second, other]], classificationRevision = 1,
    subject: typeof search = importVideo) {
    const scope = { ...event, classificationRevision, subject, authorId, recordedAt: receipt.recordedAt };
    const proof = <T>(value: T, target: object = scope) => ({
      scope: structuredClone(target), value, verified: true, expiresAtMs: Date.now() + 60000,
    });
    const records = new Map(rows.map(([row, text]) => {
      const { id: talkId, threadId } = row;
      const assignmentId = "assignment-" + talkId;
      const inspection = fixture(row, assignmentId);
      const target = { ...scope, talkId, threadId, assignmentId, admissionId: "m1", latestRunId: "run-1",
        policyRevision: 7, workerId: "mac", environmentId: "local", t3ProjectId: "project" };
      const work = { talkId, threadId, updatedAt: time.toISOString(), jobs: [] };
      const version = run(`SELECT xmin::text FROM "BuildTalk" WHERE id='${talkId}'`);
      const purpose = proof({ state: "owner-confirmed", confirmedBy: authorId, revision: 1, text }, { ...target, work, version });
      return [talkId, { inspection, work, purpose, eligibility: proof("eligible-online", target) }] as const;
    }));
    const history = proof("verified-unsent");
    const coverage = proof({ complete: true, open: [...records.keys()].sort().map(id => records.get(id)!.work) });
    const readers: ClarificationReaders = {
      history: id => id === eventId && history, coverage: id => id === eventId && coverage,
      confirmedPurpose: id => records.get(id)?.purpose, eligibility: id => records.get(id)?.eligibility,
      inspection: id => records.get(id)!.inspection,
    };
    const view = createRoutingClarification(readers);
    const request = { action: "preview-review-note-routing", eventId, classificationRevision } as const;
    const compare = () => view.compare(request, entry);
    const choose = (answer: unknown) => view.choose(request, entry, answer);
    async function ask(line = first) {
      const result = await compare();
      assert.ok(result && typeof result !== "string" && result.advice === "outcome");
      assert.equal(describeClarification(result).split("?").length, 2);
      assert.doesNotMatch(JSON.stringify(result), /private|keep-notes|another-plan|70000000|synthetic|threadId|Keep my notes/i);
      assert.deepEqual(result.choices.map(c => c.purpose).sort(), rows.map(([, text]) => text).sort());
      const option = result.choices.find(c => c.purpose === line)!;
      return { choice: option.choice };
    }
    return { compare, choose, ask, view, request, records, history, coverage, readers };
  }

  const before = await state();
  await t.test("same titles, reversed presentation, explicit answer, no fallback on busy work or a question", async () => {
    const f = issue();
    const answer = await f.ask();
    assert.equal(routingPreviewRequest.safeParse({ ...f.request, ...answer }).success, false);
    assert.deepEqual(await f.choose(answer), { advice: "suggest", purpose: first });
    assert.deepEqual(await f.choose(answer), { advice: "stale-choice" });
    const { metadata } = f.records.get(second.id)!.inspection;
    Object.assign(metadata, { status: "running", activeRunId: "run-1" });
    assert.deepEqual(await f.choose(await f.ask(other)), { advice: "wait", purpose: other });
    Object.assign(metadata, { status: "waiting", pendingRequestCount: 1, waitingForInput: true });
    assert.deepEqual(await f.choose(await f.ask(other)), { advice: "blocked", purpose: other });
    const swapped = issue([[second, first], [talk, other]]);
    Object.assign(swapped.records.get(second.id)!.inspection.metadata, { status: "running", activeRunId: "run-1" });
    assert.deepEqual(await swapped.choose(await swapped.ask()), { advice: "wait", purpose: first });
    for (const args of probes) {
      assert.equal(args.length, 1);
      assert.deepEqual(Object.keys(args[0] as object).sort(), ["environmentId", "projectId", "threadId"]);
    }
  });

  await t.test("no proof, revoked confirmation or conflicting owner cannot expose any option", async () => {
    const n = probes.length;
    const f = issue();
    f.history.verified = false;
    assert.deepEqual(await f.compare(), { advice: "history-unknown" });
    f.history.verified = true;
    f.history.value = "possible-send";
    assert.deepEqual(await f.compare(), { advice: "delivery" });
    f.history.value = "verified-unsent";
    f.coverage.value.open.pop();
    assert.deepEqual(await f.compare(), { advice: "incomplete" });
    for (const patch of [{ verified: false }, { expiresAtMs: 1 }, { value: first },
      { value: { state: "proposed", text: first, revision: 1, confirmedBy: authorId } },
      { value: { state: "owner-confirmed", text: first, revision: 1, confirmedBy: "another-owner" } },
      { value: { state: "owner-confirmed", text: other, revision: 1, confirmedBy: authorId } }]) {
      const g = issue();
      Object.assign(g.records.get(talk.id)!.purpose, patch);
      assert.deepEqual(await g.compare(), { advice: "purpose-unknown" });
    }
    for (const patch of [{ editionKey: "substo" }, { authorId: "other" }, { subject: search },
      { eventId: randomUUID() }, { classificationRevision: 2 }, { threadId: second.threadId }]) {
      const g = issue();
      Object.assign(g.records.get(talk.id)!.purpose.scope, patch);
      assert.deepEqual(await g.compare(), { advice: "purpose-unknown" });
    }
    assert.equal(probes.length, n);
  });

  await t.test("ignore text, position, stale keys, changed or revoked alternatives and late answers", async () => {
    const f = issue();
    for (const raw of [{ choice: first }, { choice: 0 }, { choice: randomUUID() }, { talkId: talk.id }]) {
      await f.ask();
      assert.deepEqual(await f.choose(raw), { advice: "stale-choice" });
    }
    const old = await f.ask();
    await f.ask();
    assert.deepEqual(await f.choose(old), { advice: "stale-choice" });
    const alternative = f.records.get(second.id)!;
    const key = await f.ask();
    alternative.purpose.value.revision++;
    assert.deepEqual(await f.choose(key), { advice: "stale-choice" });
    const next = await f.ask();
    alternative.purpose.verified = false;
    assert.deepEqual(await f.choose(next), { advice: "purpose-unknown" });
    alternative.purpose.verified = true;
    const a = await f.ask();
    const last = f.records.get(talk.id)!.inspection;
    last.response.observe = async () => { alternative.purpose.value.text = "Changed"; return last.metadata; };
    assert.deepEqual(await f.choose(a), { advice: "stale-choice" });
    last.response.observe = async () => { f.history.value = "possible-send"; return last.metadata; };
    assert.deepEqual(await f.compare(), { advice: "delivery" });
    assert.deepEqual(await f.choose(a), { advice: "delivery" });
  });
  assert.deepEqual(await state(), before);

  await t.test("an earlier request cannot publish its reply over a newer comparison", async () => {
    const f = issue();
    const answer = await f.ask();
    const last = f.records.get(talk.id)!.inspection;
    const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
    let delayed = true;
    last.response.observe = async () => {
      if (delayed) { delayed = false; started.resolve(); await finish.promise; }
      return last.metadata;
    };
    const late = f.choose(answer);
    await started.promise;
    const fresh = await f.ask();
    finish.resolve();
    assert.deepEqual(await late, { advice: "stale-choice" });
    assert.deepEqual(await f.choose(fresh), { advice: "suggest", purpose: first });
  });

  await t.test("recheck session and membership, including revocation followed by reinstatement", async () => {
    const f = issue();
    const key = await f.ask();
    run('UPDATE "BuildProjectMember" SET "revokedAt"=now()');
    try {
      await assert.rejects(f.choose(key), BuildForbidden);
      await assert.rejects(f.choose(key), BuildForbidden);
    }
    finally { run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL'); }
    const next = await f.ask();
    run('UPDATE "BuildProjectMember" SET "revokedAt"=now(); UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    assert.deepEqual(await f.choose(next), { advice: "stale-choice" });
    const answer = await f.ask();
    const last = f.records.get(talk.id)!.inspection;
    last.response.observe = async () => { session.sessionId = "changed"; return last.metadata; };
    try { await assert.rejects(f.choose(answer), BuildForbidden); }
    finally { session.sessionId = entry.sessionId; }
  });
  assert.deepEqual(await state(), before);

  await t.test("replacement under identical keys and an additional plan both invalidate the whole comparison", async () => {
    const f = issue();
    const answer = await f.ask();
    await db.buildTalk.delete({ where: { id: second.id } });
    await db.buildTalk.create({ data: { ...second, updatedAt: time } });
    // Even fresh proofs for a replacement cannot validate an old comparison.
    const replacement = issue();
    Object.assign(f.readers, replacement.readers);
    assert.deepEqual(await f.choose(answer), { advice: "stale-choice" });
    const g = issue();
    const next = await g.ask();
    await db.buildTalk.create({ data: { ...third, updatedAt: time } });
    const h = issue([[third, "Keep captions"], [talk, first], [second, other]]);
    Object.assign(g.readers, h.readers);
    assert.deepEqual(await g.choose(next), { advice: "stale-choice" });
    assert.deepEqual(await h.choose(await h.ask("Keep captions")), { advice: "suggest", purpose: "Keep captions" });
  });

  await t.test("refile during a wait, choose explicitly on Search sources, then return to Import video", async () => {
    const f = issue([[third, "Keep captions"], [talk, first], [second, other]]);
    const key = await f.ask();
    const last = f.records.get(third.id)!.inspection;
    last.response.observe = async () => { await fileUnder(1, search); return last.metadata; };
    assert.equal(await f.choose(key), "changed");
    const fourth = { ...talk, id: "search-plan", threadId: "private-search" };
    await db.buildTalk.create({ data: { ...fourth, updatedAt: time, plan: { ...talk.plan, subject: search } } });
    const g = issue([[fourth, searchLine]], 2, search);
    const filed = await state();
    assert.deepEqual(await g.choose(await g.ask(searchLine)), { advice: "suggest", purpose: searchLine });
    assert.deepEqual(await state(), filed);
    const old = await g.ask(searchLine);
    await fileUnder(2, importVideo);
    assert.equal(await g.choose(old), "changed");
    assert.equal(await f.compare(), "changed");
  });
  const final = await state();
  assert.deepEqual(final[3], before[3]);
  assert.deepEqual(final.slice(5), before.slice(5));

  await t.test("explicit confirmation stages one conditional reference and rolls back a refusal",async()=>{
    const {associationUrl}=await import("../auth/association-request");
    const {reviewHandoff}=await import("./routing-handoff");
    const auth={...entry,request:new Request(associationUrl,{method:"POST",headers:entry.request.headers})};
    const f=issue([[talk,first],[second,other],[third,"Keep captions"]],3);
    const input=f.request;
    run("CREATE TABLE private_outbox (attempt uuid PRIMARY KEY, ref text NOT NULL)");
    let accept=false,stages=0,limitPerDay=0;
    const service=reviewHandoff(f.readers,{
      authorize:async scope=>{
        assert.equal(scope.talkId,talk.id);
        assert.equal(scope.classificationRevision,3);
        return {historyProofId:randomUUID(),expires:Date.now()+10000,limitPerDay};
      },
      async stage(tx,scope,op,ref) {
        stages++;
        assert.equal(scope.previousRun,"run-1");
        assert.deepEqual(JSON.parse(ref),{kind:"library-request-reference",...event,classificationRevision:3});
        await tx.$executeRaw`INSERT INTO private_outbox VALUES(${op.attempt.attemptId}::uuid,${ref})`;
        return accept;
      },
    });
    async function select() {
      const shown=await service.compare(input,auth);
      assert.ok(shown && typeof shown!=="string" && shown.advice==="outcome");
      const choice=shown.choices.find(c=>c.purpose===first)!.choice;
      const offer=await service.choose(input,auth,{choice});
      assert.ok(offer && typeof offer!=="string" && "confirmation" in offer);
      return {action:"confirm-reference",confirmation:offer.confirmation};
    }
    const confirm=(value:unknown)=>service.confirm(input,auth,value);
    const count=()=>run("SELECT count(*) FROM private_outbox");
    const unused=await select();
    assert.equal(await confirm({...unused,threadId:"other"}),"held");
    assert.equal(await confirm(unused),"held");
    const stale=await select();
    f.history.value="possible-send";
    assert.equal(await confirm(stale),"held");
    f.history.value="verified-unsent";
    assert.equal(await confirm(await select()),"held");
    limitPerDay=1;
    run('UPDATE "BuildControl" SET paused=true');
    await assert.rejects(confirm(await select()),BuildForbidden);
    assert.equal(stages,0);
    run('UPDATE "BuildControl" SET paused=false');
    await assert.rejects(confirm(await select()),BuildForbidden);
    assert.equal(stages,1);
    assert.equal(count(),"0");
    assert.equal(await db.buildRoutingAttempt.count(),0);
    accept=true;
    const ok=await select();
    const results=await Promise.all([confirm(ok),confirm(ok)]);
    assert.deepEqual(results.sort(),["held","queued"]);
    assert.equal(count(),"1");
    assert.equal(await db.buildRoutingAttempt.count(),1);
    assert.equal(await db.buildRoutingReceipt.count(),0);
    assert.deepEqual(await service.compare(input,auth),{advice:"delivery"});
    assert.equal(await db.buildJob.count(),0);
    assert.deepEqual((await state())[3],before[3]);
  });
  assert.deepEqual(forbidden, []);
  assert.equal(network.mock.callCount(), 0);
});
