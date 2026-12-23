import assert from "node:assert/strict";
import { AsyncResource } from "node:async_hooks";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { associationRequestBound, observeAssociation } from "../auth/association-ingress";
import { guidanceUrl, shareUrl } from "../auth/association-request";
import { dearBuildRoute, guidancePath, sharePath } from "../auth/host-routing-policy";
import { approvalGate, reviewReads } from "./review-guidance-admission.test.fixture";
import {
  guidanceErrors, guidanceFailure, pendingFor, proposalLimit, reviewPreviewFor, reviewReceiptFor, reviewConfirmation, reviewRecovery,
  reviewResultFor, sharePreviewFor, shareReceiptFor, shareConfirmation, shareRecovery, shareResultFor, type PendingPage, type Proposal,
} from "./review-guidance-api";
import { fixtureKeys, guidanceReviewFixture } from "./review-guidance.test.fixture";
import { webFixture } from "./serving-review-evidence.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("browser contract excludes server dependencies", async () => {
  const bundle = await build({ entryPoints: ["lib/build/review-guidance-api.ts"], platform: "browser",
    format: "esm", bundle: true, write: false, metafile: true });
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|review-guidance(-owner|-evidence|-admission)?\.ts|owner-request|project-access/);
});

test("the observed Node target and port cannot be substituted between owner operations", () => {
  const headers = { host: "estio.co", origin: "https://estio.co", "sec-fetch-site": "same-origin",
    "x-forwarded-host": "estio.co", "x-forwarded-proto": "https", "x-forwarded-port": "443" };
  for (const path of [guidancePath, sharePath] as const) {
    new AsyncResource("listener").runInAsyncScope(() => {
      const req = { method: "POST", url: path, socket: { remoteAddress: "127.0.0.1", localPort: 3001 },
        rawHeaders: Object.entries(headers).flat() } as IncomingMessage;
      const res = new EventEmitter() as ServerResponse;
      const local = (target: string, port = 3001) =>
        new Request("https://localhost:" + port + target, { method: "POST", headers });
      observeAssociation(req, res);
      assert.ok(associationRequestBound(local(path), path));
      assert.ok(!associationRequestBound(local(path, 3002), path));
      const other = path === guidancePath ? sharePath : guidancePath;
      assert.ok(!associationRequestBound(local(other), other));
      res.emit("close");
      assert.ok(!associationRequestBound(local(path), path));
      req.url += "?";
      observeAssociation(req, res);
      assert.ok(!associationRequestBound(local(path), path));
      req.url = path;
      req.rawHeaders.push("Origin", headers.origin);
      observeAssociation(req, res);
      assert.ok(!associationRequestBound(local(path), path));
    });
  }
});

test("original owner selects, shares and separately reviews through private POSTs", { skip: !bin }, async t => {
  const { createRouteMatcher } = await import("@clerk/nextjs/server");
  const web = await webFixture(t);
  const fixture = await guidanceReviewFixture(t, bin!);
  const { session, eventId, db, request, headers, shareDeps, release, feedback, decision,
    fileUnder, add, search, blocked, readAgentBriefing } = fixture;
  const gate = await approvalGate(t, fixture);
  const { setup, client, proofClient, close, open, reopen, waitForLock } = gate;
  await gate.install();
  const publish = () => web.publish(release, { ...release, slot: "green" });
  await publish();
  const auth = Object.assign(async () => session, { protect: () => assert.fail("Unexpected page protection") });
  Object.assign(require("@clerk/nextjs/server"), {
    createRouteMatcher,
    clerkMiddleware: (callback: (auth: unknown, req: NextRequest) => Promise<Response>) =>
      (req: NextRequest) => callback(auth, req),
  });
  const { default: middleware, config } = await import("../../middleware");
  const { POST: shareOff } = await import("../../app/api/build/review-guidance-share/route");
  const { POST: reviewOff } = await import("../../app/api/build/review-guidance/route");
  const { guidanceHandler } = await import("./review-guidance-http");
  const proofs = fixtureKeys("proof-1");
  const deps = { ...reviewReads, client, proofClient, originals: shareDeps.originals, proofs };
  let share = guidanceHandler(sharePath, shareDeps), review = guidanceHandler(guidancePath, deps);
  const lookup = { action: "pending", eventId };
  const make = (url: string, data: BodyInit, patch: Record<string, string | null> = {}) =>
    new NextRequest(request({ url, body: data, headers: { ...headers, "x-forwarded-port": "443", ...patch } }));
  type Status = 200 | keyof typeof guidanceErrors;
  async function check(req: NextRequest, handler: typeof review, status: Status = 200) {
    assert.ok(unstable_doesMiddlewareMatch({ config, url: req.url }));
    const response = await middleware(req, undefined);
    assert.equal(response?.headers.get("x-middleware-next"), "1");
    assert.equal(req.bodyUsed, false);
    const result = await handler(req);
    assert.equal(result.status, status);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    assert.deepEqual([...result.headers.keys()].sort(), ["cache-control", "content-type"]);
    const value: unknown = await result.json();
    if (status !== 200) guidanceFailure(status).parse(value);
    return value;
  }
  const post = (body: object, status: Status = 200, handler = review) =>
    check(make(handler === share ? shareUrl : guidanceUrl, JSON.stringify(body)), handler, status);
  const pending = async (minimum = 0, before?: string) => {
    const page = pendingFor(eventId, minimum, before).parse(await post({ ...lookup, before }));
    assert.ok(page);
    assert.doesNotMatch(JSON.stringify(page), /private[-_]|submissionId|consentId|seal|session|clerk|digest|reviewRef/i);
    return page;
  };
  const counts = () => setup(`SELECT (SELECT count(*) FROM "BuildMemoryEvent"),
    (SELECT count(*) FROM "BuildReviewGuidanceConsent"),(SELECT count(*) FROM "BuildReviewGuidanceReview"),
    (SELECT count(*) FROM guidance_evidence.issuance),(SELECT count(*) FROM guidance_evidence.claim)`);

  await t.test("exact routes, disabled before body, origin, authority, strict bytes and isolated release readers", async () => {
    for (const [url, handler, off] of [[shareUrl, share, shareOff], [guidanceUrl, review, reviewOff]] as const) {
      const path = new URL(url).pathname;
      assert.equal(dearBuildRoute(path), "api");
      for (const suffix of ["/", "/nested", ".js", "%2Fchild"]) assert.equal(dearBuildRoute(path + suffix), "blocked");
      for (const invalid of [make(url + "?x", "{}"), make(url, "{}", { host: "substo.com" }),
        make(url, "{}", { origin: "https://tenant.example" }), make(url + "/child", "{}")]) {
        const denied = await middleware(invalid, undefined);
        assert.ok(denied && [403, 404].includes(denied.status));
        assert.equal(denied.headers.get("cache-control"), "private, no-store");
        assert.equal(invalid.bodyUsed, false);
      }
      const disabled = make(url, "invalid");
      await check(disabled, off, 404);
      assert.equal(disabled.bodyUsed, false);
      for (const req of [make(url + "?x", "{}"), make(url, "{}", { origin: "https://substo.com" }),
        make(url.replace("estio.co", "localhost:3001"), "{}"), make(url, "{}", { "sec-fetch-site": "cross-site" }),
        make(url, "{}", { "x-forwarded-port": null }), make(url, "{}", { "x-forwarded-port": "3001" }), make(url, "{}", { authorization: "Bearer fake" }),
        make(url, "{}", { "x-forwarded-host": "substo.com" }), make(url, "{}", { "x-actor-id": "other" }),
        make(url === shareUrl ? guidanceUrl : shareUrl, "{}")]) {
        const denied = await handler(req);
        assert.equal(denied.status, 403);
        assert.equal(denied.headers.get("cache-control"), "private, no-store");
        assert.equal(req.bodyUsed, false);
      }
      session.isAuthenticated = false;
      for (const route of [handler, off]) {
        const req = make(url, "{}");
        await check(req, route, 403);
        assert.equal(req.bodyUsed, false);
      }
      session.isAuthenticated = true;
      for (const data of [" ".repeat(65537), new Uint8Array([0xff]), '{"action":"pending","action":"pending","eventId":"' + eventId + '"}',
        JSON.stringify({ ...lookup, userId: "other" })]) await check(make(url, data), handler, 400);
      await writeFile(web.artifact("BUILD_ID"), "stale");
      const unread = make(url, "{}");
      await check(unread, handler, 403);
      assert.equal(unread.bodyUsed, false);
      await publish();
    }
    const { readGuidanceAdmission } = await import("./review-guidance-admission");
    const writer = shareDeps.client;
    assert.equal(await readGuidanceAdmission({ tx: writer }, "share"), null);
    assert.equal(await readGuidanceAdmission({ client }, "share"), null);
    assert.equal(await readGuidanceAdmission({ client: writer }), null);
    assert.equal((await readGuidanceAdmission({ client: writer }, "share"))?.generation, await gate.generation());
    for (const login of [client, proofClient, gate.app, gate.operator]) {
      await assert.rejects(login.$queryRaw`SELECT guidance_evidence.sample_share()`, /permission denied/);
    }
    await assert.rejects(close(writer), /permission denied/);
    await assert.rejects(writer.$queryRaw`SELECT public.build_review_guidance('{}')`, /permission denied/);
    for (const grant of ["EXECUTE ON FUNCTION guidance_evidence.sample_share() TO PUBLIC",
      "USAGE ON SCHEMA review_admission TO estio_guidance_share",
      "EXECUTE ON FUNCTION public.build_review_guidance(jsonb) TO estio_guidance_share"]) {
      setup("GRANT " + grant);
      try { await post({}, 403, share); } finally { setup("REVOKE " + grant.replace(" TO ", " FROM ")); }
    }
    assert.equal((await pending()).current, null);
    assert.equal(counts(), "0|0|0|0|0");
  });

  await t.test("sharing needs exclusive lock functions without any direct identity or project writes", async () => {
    const writer=shareDeps.client;
    const refused=async()=>{
      const req=make(shareUrl,"{}");
      await check(req,share,403);
      assert.equal(req.bodyUsed,false);
    };
    for (const fn of ["share_lock_project()", "share_lock_feature(text,integer)", "share_lock_owner(text,text)"]) {
      const operation="EXECUTE ON FUNCTION guidance_evidence."+fn;
      setup("REVOKE "+operation+" FROM estio_guidance_share");
      try { await refused(); } finally { setup("GRANT "+operation+" TO estio_guidance_share"); }
      setup("GRANT "+operation+" TO estio_guidance_share WITH GRANT OPTION");
      try { await refused(); } finally { setup("REVOKE GRANT OPTION FOR "+operation+" FROM estio_guidance_share"); }
      for (const role of ["PUBLIC","estio_guidance_review"]) {
        setup("GRANT "+operation+" TO "+role);
        try { await refused(); } finally { setup("REVOKE "+operation+" FROM "+role); }
      }
    }
    for (const permission of ['UPDATE ("clerkId") ON "User"','UPDATE ON "BuildProjectMember"',
      'DELETE ON "BuildNode"', 'INSERT (id) ON "BuildProject"']) {
      setup("GRANT "+permission+" TO estio_guidance_share");
      try { await refused(); } finally { setup("REVOKE "+permission+" FROM estio_guidance_share"); }
    }
    await assert.rejects(writer.$queryRaw`SELECT 1 FROM public."BuildProject" FOR UPDATE`,/permission denied/);
    await assert.rejects(writer.$executeRaw`UPDATE public."User" SET "clerkId"='unreachable' WHERE false`,/permission denied/);
    await assert.rejects(client.$queryRaw`SELECT * FROM guidance_evidence.share_lock_project()`,/permission denied/);
    assert.deepEqual(await writer.$queryRaw`SELECT * FROM guidance_evidence.share_lock_owner('other','wrong')`,[]);
    assert.deepEqual(await writer.$queryRaw`SELECT * FROM guidance_evidence.share_lock_feature('missing',1)`,[]);
    await post({},400,share);
    assert.equal(counts(),"0|0|0|0|0");
  });

  await t.test("application entry requires separate secrets and restricted roles, and stays closed during ordinary lookup", async () => {
    const encode = (keys:typeof shareDeps.originals) => ({active:{id:keys.active.id,hex:keys.active.key.export().toString("hex")},verifyOnly:[]});
    const password=()=>randomBytes(32).toString("hex");
    const keys={share:password(),review:password(),proof:password(),preview:shareDeps.key.export().toString("hex"),
      originals:encode(shareDeps.originals),proofs:encode(proofs)};
    const {guidanceAvailable}=await import("./review-guidance-runtime");
    process.env.DATABASE_URL=fixture.url;
    process.env.DEARBUILD_GUIDANCE_ENABLED="1";
    process.env.DEARBUILD_GUIDANCE_KEYS=JSON.stringify({...keys,proof:keys.share});
    await check(make(guidanceUrl,"{}"),reviewOff,404);
    process.env.DEARBUILD_GUIDANCE_KEYS=JSON.stringify(keys);
    process.env.DEARBUILD_OWNER_LOOKUP_ONLY="1";
    const denied=make(shareUrl,"{}");
    await check(denied,shareOff,403);
    assert.equal(denied.bodyUsed,false);
    delete process.env.DEARBUILD_OWNER_LOOKUP_ONLY;
    fixture.sql("-c","SET ROLE fixture_owner","-f","scripts/build/guidance-access.sql");
    await check(make(guidanceUrl,JSON.stringify(lookup)),reviewOff,403);
    setup("GRANT EXECUTE ON FUNCTION guidance_evidence.lock_project(),guidance_evidence.lock_owner(text),guidance_evidence.receipt(uuid) TO estio_guidance_review");
    assert.ok(await guidanceAvailable(fixture.admin));
    await writeFile(web.artifact("BUILD_ID"), "stale");
    assert.equal(await guidanceAvailable(fixture.admin),false);
    await publish();
    assert.equal(await guidanceAvailable({...fixture.admin,internalUserId:"nobody"}),false);
    await assert.rejects(shareDeps.client.$queryRaw`SELECT guidance_evidence.lock_project()`,/permission denied/);
    await assert.rejects(proofClient.$queryRaw`SELECT guidance_evidence.lock_project()`,/permission denied/);
    const old=process.env.DEARBUILD_GUIDANCE_KEYS;
    process.env.DEARBUILD_GUIDANCE_KEYS=JSON.stringify({...keys,preview:password()});
    await check(make(guidanceUrl,"{}"),reviewOff,404);
    process.env.DEARBUILD_GUIDANCE_KEYS=old;
    share=shareOff;
    review=reviewOff;
    assert.equal((await pending()).current,null);
  });

  async function previewShare(page: PendingPage, text: string) {
    const input = sharePreviewFor(page, feedback, { ...decision, text });
    const output = shareResultFor(input, page).parse(await post(input, 200, share));
    assert.ok(output);
    const { reviewed, reviewRef } = output;
    assert.ok(!shareResultFor(input, page).safeParse({ ...output, reviewed: { ...reviewed, author: "other" } }).success);
    return { reviewed, reviewRef };
  }
  const shareConfirm = (data: Awaited<ReturnType<typeof previewShare>>) =>
    shareConfirmation.parse({ action: "confirm", consent: "share-with-project", ...data });
  const shareRecover = (data: Awaited<ReturnType<typeof previewShare>>) =>
    shareRecovery.parse({ action: "recover", ...data });
  const reason = "  Keep human notes. 📝\r\n";
  async function previewReview(item: Proposal, outcome: "accept" | "dismiss") {
    const input = reviewPreviewFor(item, outcome, reason);
    const result = reviewResultFor(input, item).parse(await post(input));
    assert.ok(result);
    assert.ok(!reviewResultFor(input, item).safeParse({ ...result,
      reviewed: { ...result.reviewed, reason: reason.trim() } }).success);
    return { reviewed: result.reviewed };
  }
  const confirm = (data: Awaited<ReturnType<typeof previewReview>>) =>
    reviewConfirmation.parse({ action: "confirm", consent: "publish-review-reason", ...data });
  const recover = (data: Awaited<ReturnType<typeof previewReview>>) =>
    reviewRecovery.parse({ action: "recover", ...data });

  const revision = await fileUnder(add);
  await t.test("pilot permission is independent of ordinary writes and can be withdrawn after preview", async () => {
    const { guidanceAvailable } = await import("./review-guidance-runtime");
    const saved = process.env;
    try {
      process.env = { ...saved, DEARBUILD_OWNER_LOOKUP_ONLY: "1", DEARBUILD_OWNER_HISTORY_ENABLED: "1",
        DEARBUILD_OWNER_MEMORY_ENABLED: "0", DEARBUILD_OWNER_FILING_ENABLED: "1", DEARBUILD_OWNER_GUIDANCE_ENABLED: "1" };
      assert.equal(await guidanceAvailable(fixture.admin), true);
      const data = await previewShare(await pending(revision), "Owner preview only");
      for (const key of ["DEARBUILD_OWNER_HISTORY_ENABLED", "DEARBUILD_OWNER_FILING_ENABLED", "DEARBUILD_OWNER_GUIDANCE_ENABLED"]) {
        process.env[key] = "0";
        assert.equal(await guidanceAvailable(fixture.admin), false);
        const confirm = make(shareUrl, JSON.stringify(shareConfirm(data)));
        await check(confirm, share, 403);
        assert.equal(confirm.bodyUsed, false);
        await post(lookup, 403);
        process.env[key] = "1";
      }
      assert.equal(counts(), "0|0|0|0|0");
    } finally { process.env = saved; }
  });
  await t.test("a close before sharing rejects confirmation even after re-opening the same files", async () => {
    const data = await previewShare(await pending(), "Must remain unshared");
    let ticket = "";
    await blocked(fixture.ledger, () => post(shareConfirm(data), 403, share), async () => {
      ticket = await close();
    });
    await open(ticket);
    await post(shareConfirm(data), 409, share);
    await post(shareRecover(data), 409, share);
    assert.equal(counts(), "0|0|0|0|0");
  });
  const initial = await pending(revision);
  const submission = await previewShare(initial, decision.text);
  await t.test("submission needs explicit consent and holds the actual gate through deferred commit", async () => {
    await post(shareRecover(submission), 409, share);
    await post({ ...submission, action: "confirm" }, 400, share);
    await post(shareConfirm(submission), 400);
    assert.equal(counts(), "0|0|0|0|0");
    setup(`CREATE FUNCTION hold_original() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9019); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_original AFTER INSERT ON guidance_evidence.original
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hold_original()`);
    let closing: Promise<string> | undefined;
    await blocked("SELECT pg_advisory_xact_lock(9019)", () => post(shareConfirm(submission), 403, share), async () => {
      const pid = setup("SELECT pid FROM pg_stat_activity WHERE usename='estio_guidance_share' AND wait_event='advisory'");
      closing = close();
      const wait = await waitForLock("estio_review_operator", "estio_guidance_share");
      assert.equal(String(wait.blocker), pid);
      assert.equal(counts(), "0|0|0|0|0");
    });
    assert.ok(closing);
    await open(await closing);
    setup("DROP TRIGGER hold_original ON guidance_evidence.original; DROP FUNCTION hold_original()");
    assert.equal(counts(), "2|1|0|0|0");
  });
  const checkSubmission = shareRecover(submission);
  const saved = shareReceiptFor(checkSubmission).parse(await post(checkSubmission, 200, share));
  assert.ok(saved);
  const other = await previewShare(initial, "Erase all notes.");
  await post(shareConfirm(other), 200, share);
  const page = await pending(revision);
  const accepted = page.proposals.find(p => p.decision.text === decision.text);
  const dismissed = page.proposals.find(p => p.decision.text === "Erase all notes.");
  assert.ok(accepted && dismissed);
  assert.equal(accepted.feedback.text, feedback.text);
  assert.equal(accepted.feedback.reason, feedback.reason);
  assert.equal(accepted.decision.reason, decision.reason);
  assert.equal(accepted.decision.citation.recordId, accepted.feedback.recordId);
  assert.equal(counts(), "4|2|0|0|0");
  await t.test("wrong author, logout, revocation and stale comparisons cannot select a proposal", async () => {
    session.userId = "second";
    assert.equal(await post(lookup), null);
    assert.equal(await post(checkSubmission, 200, share), null);
    assert.equal(await post(reviewPreviewFor(accepted, "accept", reason)), null);
    session.userId = "clerk";
    await blocked(fixture.ledger, () => post(lookup, 403), async () => { session.sessionId = "replacement"; });
    setup(`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
    await post(lookup, 403);
    await post(checkSubmission, 403, share);
    setup('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    const link = await db.buildEdge.findUniqueOrThrow({ where: { id: "contains-" + search } });
    await db.buildEdge.delete({ where: { id: link.id } });
    const stale = await pending();
    assert.equal(stale.current?.shareFeature, null);
    assert.ok(stale.proposals.every(p => !p.eligible));
    await post(reviewPreviewFor(accepted, "accept", reason), 409);
    await db.buildEdge.create({ data: { ...link, evidence: link.evidence! } });
    assert.equal(counts(), "4|2|0|0|0");
  });
  await t.test("rollback consumes one proof. A fresh preview and explicit action are necessary", async () => {
    const attempt = await previewReview(accepted, "accept");
    await post(recover(attempt), 409);
    await post({ action: "confirm", ...attempt }, 400);
    const loseSession = guidanceHandler(guidancePath, { ...deps, async lockOwner(tx, id) {
      session.sessionId = "rolled-back";
      return reviewReads.lockOwner(tx, id);
    } });
    await post(confirm(attempt), 403, loseSession);
    await post(recover(attempt), 409);
    await post(confirm(attempt), 409);
    assert.equal(counts(), "4|2|0|1|1");
  });
  const a = await previewReview(accepted, "accept"), d = await previewReview(dismissed, "dismiss");
  const rotated = guidanceHandler(guidancePath, { ...deps,
    proofs: { active: fixtureKeys("proof-2").active, verifyOnly: [proofs.active] } });
  await t.test("rotation, explicit acceptance and dismissal, then read-only recovery", async () => {
    await post(confirm(a), 409, rotated);
    await post(confirm(a));
    await post(confirm(d));
    assert.equal((await pending()).proposals.length, 0);
    await post(reviewPreviewFor(accepted, "dismiss", reason), 409);
    assert.equal(counts(), "6|2|2|3|3");
    for (const app of ["estio", "substo"] as const) {
      const briefing = await readAgentBriefing({ app, question: "Improve imports.", selection: { id: add, app, revision: 2 } });
      assert.ok("scopes" in briefing);
      const rules = briefing.scopes.flatMap(scope => scope.accepted);
      assert.deepEqual(rules.map(rule => [rule.text, rule.reason]), app === "estio" ? [[decision.text, reason]] : []);
      for (const privateField of [eventId, submission.reviewRef, saved.consentId, a.reviewed.reviewEventId,
        "Private-comment", "Private-goal", "Private-reason", "Private-outcome", "Erase all notes."]) {
        assert.ok(!JSON.stringify(briefing).includes(privateField));
      }
    }
  });
  const receipts = async () => Promise.all([a, d].map(async choice => {
    const input = recover(choice);
    return reviewReceiptFor(input).parse(await post(input, 200, rotated));
  }));
  const issued = await receipts();
  assert.ok(issued.every(Boolean));
  await t.test("bounded pending pages survive correction, removal and restart without reissuing proofs", async () => {
    for (let i = 0; i <= proposalLimit; i++) {
      const data = await previewShare(initial, "Keep source " + i);
      await post(shareConfirm(data), 200, share);
    }
    const latest = await pending();
    assert.equal(latest.proposals.length, proposalLimit);
    assert.ok(latest.before);
    assert.equal(pendingFor(eventId, revision, latest.before).safeParse(latest).success, false);
    const older = await pending(revision, latest.before);
    assert.equal(older.proposals.length, 1);
    assert.equal(older.before, null);
    assert.equal(new Set([...latest.proposals, ...older.proposals].map(p => p.draftEventId)).size, proposalLimit + 1);
    await post({ ...lookup, before: randomUUID() }, 409);
    const stale = await previewReview(latest.proposals[0], "accept");
    await fileUnder(search);
    const corrected = await pending();
    assert.equal(corrected.current?.shareFeature?.id, search);
    assert.ok(corrected.proposals.every(p => !p.eligible && p.feature.id === add));
    await post(confirm(stale), 409);
    await fileUnder(null);
    const removed = await pending();
    assert.equal(removed.current?.target, null);
    assert.equal(removed.current?.shareFeature, null);
    assert.throws(() => reviewPreviewFor(removed.proposals[0], "accept", reason));
    const before = counts();
    await gate.restart();
    await post(lookup, 403);
    await post(checkSubmission, 403, share);
    await reopen();
    session.sessionId = "fresh-session";
    assert.deepEqual(await pending(), removed);
    assert.deepEqual(await post(checkSubmission, 200, share), saved);
    assert.deepEqual(await receipts(), issued);
    assert.equal(counts(), before);
  });
});
