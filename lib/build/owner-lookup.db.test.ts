import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ownerBriefingPreview } from "./briefing-preview-api";
import { jobSpec, proposalDraft } from "./contract";
import { autoArchive } from "./conversations";
import { ownerMemoryPage } from "./product-memory-api";
import { ownerOverview } from "./product-overview-api";
import { adminProject, BuildForbidden, getAdminProject, getWorkerBinding, getExternalProject } from "./project-access";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { planKey } from "./talk-policy";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const trial = "DEARBUILD_OWNER_LOOKUP_ONLY", identity = "DEARBUILD_OWNER_IDENTITY_ENABLED";
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED";
const headers = { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  "x-forwarded-port": "443", "x-studio-tenant": null, cookie: "__session=fixture" };
const id = "library-import", name = "Import video", alias = "Add source";
const feature = { kind: "feature", name: alias, app: "both", product: "studio", purpose: "Add video",
  intent: "Keep notes", journey: "Paste URL", observed: "private-observation", sourceRefs: [], sourceRevision: "r1",
  freshness: "unknown", checks: [], coverage: "inferred" };
const rename = { action: "confirm-feature", id, name, revision: 1, app: "both", primaryArea: "Studio",
  aliases: [alias], priorKeys: [] };
const answers = { estio: "Reuse the source and preserve human notes.", substo: "Keep repeated imports separate." };
const selection = (app: string) => ({ id, app, revision: 2 });
const target = (app: string) => ({ subjectId: id, app, nodeRevision: 2, kind: "feature" });
const read = { action: "read", target: target("estio") };
const feedback = (app: string) => ({ action: "feedback", submissionId: "private-" + app, recordId: "note-" + app,
  eventId: "capture-" + app, expectedRevision: 0, text: "Original words for " + app, reason: "Original reason" });

test("owner lookup trial through the actual handlers on private PostgreSQL", { skip: !bin }, async t => {
  for (const key of [trial, identity, memory, "DEARBUILD_ASSOCIATION_REVIEW_KEY", "DEARBUILD_REVIEW_ENABLED",
    "DEARBUILD_REVIEW_ENVIRONMENT", "BUILD_WORKER_HTTP_SECRET", "BUILD_EXTERNAL_SECRET", "BUILD_WORKER_ID"]) {
    const saved = process.env[key];
    delete process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  const { admin, db, sql, request, session, ambient, blocked } = await reviewFixture(t, bin!);
  const projectId = admin.project.projectId;
  const { GET, POST } = await import("../../app/api/build/route");
  const { POST: change } = await import("../../app/api/build/product-identity/route");
  const { POST: link } = await import("../../app/api/build/product-link/route");
  const { POST: history } = await import("../../app/api/build/product-memory/route");
  const { POST: file } = await import("../../app/api/build/review-note-association/route");
  const { POST: review } = await import("../../app/api/build/review/route");
  const noNetwork = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network request"));
  const url = origin + "/api/build";
  const get = (query = "") => GET(request({ method: "GET", url: url + query, headers, body: null }));
  const req = (path: string, value: unknown, extra: Record<string, string | null> = {}) =>
    request({ url: url + path, headers: { ...headers, ...extra }, body: JSON.stringify(value) });
  const post = (value: unknown) => history(req("/product-memory", value));
  const resolve = (value: unknown) => link(req("/product-link", value));
  async function expect(result: Promise<Response>, status = 200) {
    const response = await result;
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    if (status !== 200) assert.deepEqual(Object.keys(data), ["error"]);
    return data;
  }

  await t.test("absent mode preserves defaults and ignores caller opt-in", async () => {
    await expect(history(req("/product-memory", read, { "x-dearbuild-owner-lookup-only": "1" })), 404);
    await expect(change(req("/product-identity", rename)), 404);
    const normal = await expect(get("?lookupOnly=1"));
    assert.ok(!("mode" in normal) && Array.isArray(normal.talks) && Array.isArray(normal.jobs));
    assert.deepEqual(await expect(resolve({ alias })), { kind: "unknown" });
  });

  const member = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`;
  await t.test("one-time enrollment requires a single linked Estio administrator and no previous membership", async () => {
    const enroll = () => sql("-f", "prisma/migrations/20261220110000_dearbuild_lookup_owner/migration.sql");
    const count = () => db.buildProjectMember.count();
    process.env[trial] = "1";
    sql("-c", `INSERT INTO "User" (id, "authRealm", "platformRole", "clerkId")
      VALUES ('second','estio','PLATFORM_ADMIN',NULL), ('foreign','substo','PLATFORM_ADMIN','foreign')`);
    enroll();
    assert.equal(await count(), 0);
    sql("-c", `UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-admin'`);
    enroll();
    assert.equal(await count(), 0);
    sql("-c", `DELETE FROM "User" WHERE id = 'second'`);
    enroll();
    assert.equal(await count(), 0);
    sql("-c", `UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-admin'`);
    enroll();
    assert.equal(await count(), 1);
    assert.deepEqual(await expect(get()), { mode: "lookup-only", products: [] });
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt" = now()');
    enroll();
    await expect(get(), 403);
    assert.equal(await count(), 1);
    sql("-c", `DELETE FROM "BuildProjectMember"; DELETE FROM "User" WHERE id = 'foreign'`);
    delete process.env[trial];
  });

  await t.test("lookup closes worker, external reports and Review even with valid settings", async () => {
    const { reviewEnabled } = await import("../auth/dearbuild-review-http");
    const worker = process.env.BUILD_WORKER_HTTP_SECRET = randomBytes(32).toString("hex");
    const external = process.env.BUILD_EXTERNAL_SECRET = randomBytes(32).toString("hex");
    process.env.BUILD_WORKER_ID = "test-worker";
    process.env.DEARBUILD_REVIEW_ENABLED = "1";
    process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production";
    const bearer = (secret: string) => new Request(url, { headers: { host: "estio.co", authorization: "Bearer " + secret } });
    assert.ok(getWorkerBinding(bearer(worker)) && getExternalProject(bearer(external)) && reviewEnabled());
    for (const setting of ["1", "invalid"]) {
      process.env[trial] = setting;
      assert.equal(getWorkerBinding(bearer(worker)), null);
      assert.equal(getExternalProject(bearer(external)), null);
      assert.equal(reviewEnabled(), false);
    }
    for (const key of [trial, "BUILD_WORKER_HTTP_SECRET", "BUILD_EXTERNAL_SECRET", "BUILD_WORKER_ID",
      "DEARBUILD_REVIEW_ENABLED", "DEARBUILD_REVIEW_ENVIRONMENT"]) delete process.env[key];
  });

  await t.test("an empty trial does not bootstrap the workspace", async () => {
    process.env[trial] = "1";
    sql("-c", member);
    assert.deepEqual(await expect(get()), { mode: "lookup-only", products: [] });
    assert.equal(await db.buildControl.count(), 0);
    sql("-c", 'DELETE FROM "BuildProjectMember"');
    delete process.env[trial];
  });

  // Populate existing records through the normal owner API. No trial setup path.
  process.env[identity] = process.env[memory] = "1";
  await db.buildNode.createMany({ data: [id, "private-unconfirmed"].map(id => ({ id, projectId, spec: feature })) });
  assert.deepEqual(await expect(change(req("/product-identity", rename))), { id, revision: 2 });
  for (const [app, text] of Object.entries(answers)) {
    const recordId = "rule-" + app, draftEventId = "draft-" + app;
    for (const command of [feedback(app),
      { action: "draft", eventId: draftEventId, recordId, kind: "decision", expectedRevision: 0,
        text, reason: "Draft reason", feedbackRecordId: "note-" + app, feedbackRevision: 1 },
      { action: "accept", eventId: "accept-" + app, recordId, expectedRevision: 1,
        reason: "Decision for " + app, draftEventId, activeRevision: null }])
      await expect(post({ action: "write", target: target(app), command }));
  }
  const spec = jobSpec.parse({ title: "private-task", reason: "Testing", outcome: "Checked", scope: ["lib/video.ts"],
    acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation",
    profileId: "auto", nodeIds: [], quality: 2, tools: ["git-read"], owner: "estio-build" });
  const talkId = "private-talk", key = planKey(talkId, "r", 0);
  const plan = { runId: "r", items: [proposalDraft.parse(spec)], started: [key], at: "now" };
  await db.buildTalk.create({ data: { projectId, id: talkId, title: "private-title", plan } });
  const job = await db.buildJob.create({ data: { projectId, key, spec, state: "done", checkpoint: { talkId } } });
  assert.ok(autoArchive({ state: "idle", plan }, [job]));
  delete process.env[identity];
  delete process.env[memory];
  process.env[trial] = "1";
  const state = () => Promise.all([db.buildNode.findMany({ orderBy: { id: "asc" } }), db.buildEdge.findMany(),
    db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } }), db.buildControl.findMany(), db.buildJob.findMany(),
    db.buildTalk.findMany(), db.buildReviewNoteAssociation.findMany(), db.buildReviewTicket.findMany()]);
  const before = await state();
  const setRole = (role: string) => sql("-c", `UPDATE "BuildProjectMember" SET role = '${role}'`);

  await t.test("pilot owner, active session and unchanged first-party request are mandatory", async () => {
    async function denied() {
      await expect(get(), 403);
      for (const [handler, r] of [[history, req("/product-memory", read)], [link, req("/product-link", { alias })]] as const) {
        await expect(handler(r), 403);
        assert.equal(r.bodyUsed, false);
      }
    }
    await denied();
    sql("-c", member);
    setRole("REVIEWER");
    await denied();
    setRole("OWNER");
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt" = now()');
    await denied();
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt" = NULL');
    const original = { ...session };
    for (const patch of [{ actor: {} }, { sessionStatus: "pending" }, { sessionId: "" }, { tokenType: "api_key" },
      { userId: "" }, { isAuthenticated: false }]) {
      Object.assign(session, original, patch);
      await denied();
    }
    Object.assign(session, original);
    const invalid: Record<string, string | null>[] = [{ origin: null }, { origin: "https://substo.com" },
      { host: "tenant.example" }, { "sec-fetch-site": "same-site" }, { authorization: "Bearer fixture" }];
    for (const patch of invalid) {
      await expect(history(req("/product-memory", read, patch)), 403);
      await expect(link(req("/product-link", { alias }, patch)), 403);
    }
    const mismatch = req("/product-memory", read);
    ambient().set("cookie", "__session=replacement");
    await expect(history(mismatch), 403);
  });

  await t.test("minimal Product list, approved alias and typed ID only", async () => {
    const list = { mode: "lookup-only", products: [{ id, revision: 2, name, app: "both", kind: "feature", primaryArea: "Studio" }] };
    assert.deepEqual(await expect(get()), list);
    for (const input of [{ alias }, { alias, app: "estio" }, { hash: "#!subject/" + id, app: "substo" }])
      assert.deepEqual(await expect(resolve(input)), { kind: "subject", id, primaryArea: "Studio" });
    for (const hash of ["#" + job.id, "#!job/" + job.id, "#area:library"]) await expect(resolve({ hash }), 400);
    for (const query of ["?doc=guide", "?job=x&file=y", "?talk=" + talkId, "?projectId=other"]) await expect(get(query), 400);
    await expect(post({ ...read, projectId }), 400);
    assert.deepEqual(await expect(get()), list);
  });

  await t.test("direct originals and edition-specific guidance retain paired citations without sending", async () => {
    for (const [app, text] of Object.entries(answers)) {
      const page = ownerMemoryPage.parse(await expect(post({ action: "read", target: target(app) })));
      assert.equal(page.items[0].text, "Original words for " + app);
      assert.equal(page.items[2].text, text);
      const overview = ownerOverview.parse(await expect(post({ action: "overview", target: selection(app) })));
      const preview = ownerBriefingPreview.parse(await expect(post({ action: "preview", app,
        question: "Improve how we add videos.", selection: selection(app) })));
      const advisory = ownerBriefingPreview.parse(await expect(post({ action: "preview", app, question: alias })));
      assert.equal(advisory.status, "advisory");
      for (const answer of [preview, overview, advisory]) {
        assert.ok("subject" in answer && answer.subject.id === id && answer.subject.app === app);
        assert.deepEqual(answer.scopes.flatMap(s => s.accepted), [{ kind: "decision", text, reason: "Decision for " + app,
          citation: { subjectId: id, app, recordId: "rule-" + app, revision: 2 },
          feedbackCitation: { subjectId: id, app, recordId: "note-" + app, revision: 1 } }]);
        assert.doesNotMatch(JSON.stringify(answer), /Original words|Draft reason|private-|actorId|projectId|promptBlock/);
      }
    }
    await expect(post({ action: "overview", target: { ...selection("estio"), revision: 1 } }), 409);
  });

  await t.test("a session change, membership replacement or role loss vetoes an in-flight read", async () => {
    const replace = (value: object, during: () => void) => new ReadableStream({
      pull(c) { during(); c.enqueue(new TextEncoder().encode(JSON.stringify(value))); c.close(); },
    }, { highWaterMark: 0 });
    const changed: Request = request({ url: url + "/product-link", headers,
      body: replace({ alias }, () => changed.headers.set("origin", "https://substo.com")) });
    await expect(link(changed), 403);
    const restore = session.sessionId;
    await expect(history(request({ url: url + "/product-memory", headers,
      body: replace(read, () => { session.sessionId = "replacement"; }) })), 403);
    session.sessionId = restore;
    await expect(link(request({ url: url + "/product-link", headers,
      body: replace({ alias }, () => sql("-c", 'DELETE FROM "BuildProjectMember"; ' + member)) })), 403);
    const lock = `SELECT id FROM "BuildNode" WHERE id = 'library-import' FOR UPDATE`;
    await expect(blocked(lock, () => post(read), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt" = now()`;
    }), 403);
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt" = NULL');
    await expect(blocked(lock, () => post({ action: "overview", target: selection("estio") }), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`;
    }), 403);
    sql("-c", `UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`);
    await expect(post(read));
  });

  await t.test("conflicting flags cannot restore interactive commands, filing or unrelated reads", async () => {
    process.env[identity] = process.env[memory] = process.env.DEARBUILD_REVIEW_ENABLED = "1";
    process.env.DEARBUILD_ASSOCIATION_REVIEW_KEY = randomBytes(32).toString("hex");
    assert.equal(await getAdminProject(), null);
    assert.throws(() => adminProject(admin, "write"), BuildForbidden);
    for (const command of [{ action: "talk", text: "Send" }, { action: "talk-start", id: talkId, runId: "r" },
      { action: "pause", paused: false }, { action: "approve", id: job.id, revision: 1 }, { action: "talk-archive", id: talkId }]) {
      const r = req("", command);
      await expect(POST(r), 403);
      assert.equal(r.bodyUsed, false);
    }
    await expect(change(req("/product-identity", { ...rename, revision: 2, name: "Changed" })), 403);
    const filing = req("/review-note-association", { action: "file" });
    await expect(file(filing), 403);
    assert.equal(filing.bodyUsed, false);
    assert.equal((await review(req("/review", {}))).status, 404);
    for (const input of [{ action: "pending-decisions" }, { action: "discussions", target: selection("estio") },
      { action: "recent-review-notes" }, { action: "write", target: read.target, command: feedback("another") }])
      await expect(post(input), 403);
    await expect(post(read));
    assert.equal((await expect(get())).mode, "lookup-only");
    setRole("REVIEWER");
    await expect(get(), 403);
    await expect(post(read), 403);
    await expect(resolve({ alias }), 403);
    setRole("OWNER");
    for (const setting of ["1 ", "true", ""]) {
      process.env[trial] = setting;
      await expect(get(), 403);
      await expect(post(read), 403);
      await expect(POST(req("", { action: "pause", paused: false })), 403);
    }
    assert.deepEqual(await state(), before);
    assert.equal(noNetwork.mock.callCount(), 0);
  });

  await t.test("returning to normal restores the workspace, automatic archive and independent switches", async () => {
    process.env[trial] = "0";
    delete process.env[identity];
    delete process.env[memory];
    setRole("REVIEWER");
    await expect(post(read), 404);
    await expect(change(req("/product-identity", rename)), 404);
    const normal = await expect(get());
    assert.ok(!("mode" in normal) && normal.jobs.length === 1);
    assert.equal((await db.buildTalk.findUniqueOrThrow({ where: { id: talkId } })).state, "archived");
    assert.equal((await expect(resolve({ hash: "#!job/" + job.id }))).kind, "job");
    delete process.env[trial];
    process.env[memory] = "1";
    await expect(post(read));
    await expect(POST(req("", { action: "pause", paused: true })));
  });
});
