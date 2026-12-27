import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import { ownerBriefingPreview } from "../../lib/build/briefing-preview-api";
import { briefingLimits } from "../../lib/build/briefing-query";
import { jobSpec, proposalDraft } from "../../lib/build/contract";
import { autoArchive } from "../../lib/build/conversations";
import { first, seedLibraryDecisions, selection } from "../../lib/build/new-conversation.test.fixture";
import { ownerLookup } from "../../lib/build/owner-lookup-api";
import { ownerMemoryPage } from "../../lib/build/product-memory-api";
import { ownerOverview } from "../../lib/build/product-overview-api";
import { planKey } from "../../lib/build/talk-policy";
import { libraryFeedback, libraryRules } from "../../lib/build/test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "../../lib/build/test-postgres";
import { client, privateRuntime } from "./owner-client.fixture";
import { build, startNext, type Slot } from "./runtime.fixture";

const api = "/api/build", link = api + "/product-link", memory = api + "/product-memory";
const { id, revision } = selection;
const alias = "Add source", name = "Import video", primaryArea = "Studio";
const product = { id, revision, name, primaryArea, app: "both", kind: "feature" };
const talkId = "private-talk";
const readTarget = (app: string) => ({ subjectId: id, nodeRevision: revision, kind: "feature", app });

async function occupied(slot: Slot) {
  const probe = createServer();
  try {
    probe.listen(slot, "127.0.0.1");
    await once(probe, "listening");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") return true;
    throw error;
  }
  const closed = once(probe, "close");
  probe.close();
  await closed;
  return false;
}

function requests(send: Awaited<ReturnType<typeof client>>, agent: string) {
  return async (path: string, input?: object | string, status = 200, error?: string) => {
    const get = input === undefined;
    const headers = { "user-agent": agent, ...(get ? { origin: [] } : {}),
      ...(agent === "anonymous" ? {} : { cookie: "__session=fixture" }) };
    const reply = await send(path, input ?? "", headers, get ? "GET" : "POST");
    assert.equal(reply.status, status, agent + " " + path + " expected " + status + ", got " + reply.status);
    assert.equal(reply.cache, path.split("?")[0] === api ? "no-store" : "private, no-store");
    assert.match(reply.headers["content-type"] ?? "", /^application\/json\b/);
    assert.equal(reply.headers.location, undefined);
    assert.equal(reply.headers["set-cookie"], undefined);
    const data: unknown = JSON.parse(reply.body);
    if (status !== 200) assert.deepEqual(data, { error: error ?? "Forbidden" });
    return data;
  };
}

type RequestApi = ReturnType<typeof requests>;

async function lookup(call: RequestApi) {
  const list = ownerLookup.parse(await call(api));
  assert.deepEqual(list, { mode: "lookup-only", products: [product] });
  const subject = { kind: "subject", id, primaryArea };
  assert.deepEqual(await call(link, { alias }), subject);
  for (const app of ["estio", "substo"] as const) {
    assert.deepEqual(await call(link, { alias, app }), subject);
    assert.deepEqual(await call(link, { hash: "#!subject/" + id, app }), subject);
    const target = { id, revision, app };
    const scope = { app, subjectId: id };
    const estio = app === "estio";
    const decision = { recordId: app + "-duplicate", revision: estio ? 4 : 2 };
    const feedback = { recordId: app + "-feedback", revision: 1 };
    const rule = { kind: "decision", text: estio ? libraryRules.current : libraryRules.substo,
      reason: estio ? "Keep human notes intact." : "First decision" };
    const page = ownerMemoryPage.parse(await call(memory, { action: "read", target: readTarget(app) }));
    assert.deepEqual(page.target, readTarget(app));
    assert.deepEqual(page.related, []);
    assert.equal(page.nextPosition, null);
    assert.equal(page.items.length, estio ? 6 : 3);
    assert.partialDeepStrictEqual(page.items[0], { ...feedback, kind: "feedback",
      text: estio ? libraryFeedback.text : "Keep repeated imports separate." });
    const current = page.items.filter(item => item.current);
    assert.equal(current.length, 1);
    assert.partialDeepStrictEqual(current[0], { ...decision, ...rule, feedback, status: "accepted" });
    if (estio) assert.partialDeepStrictEqual(page.items.at(-1), { status: "draft", revision: 5, text: libraryRules.proposed });

    const expected = {
      subject: { ...target, name, kind: "feature", scope: "both" },
      scopes: [{ app, omitted: 0, accepted: [{ ...rule, citation: { ...scope, ...decision },
        feedbackCitation: { ...scope, ...feedback } }] }, { app: "both", accepted: [], omitted: 0 }],
      release: { status: "unknown" },
    };
    const overview = ownerOverview.parse(await call(memory, { action: "overview", target }));
    assert.deepEqual(overview, { ...expected, status: "found", openWork: { status: "unknown", proposals: [], tasks: [] } });
    const preview = { action: "preview", question: first.question, app };
    const guidance = { ...expected, reason: null, incomplete: true, limits: briefingLimits,
      openWork: { status: "unknown", reason: null, items: [] } };
    assert.deepEqual(ownerBriefingPreview.parse(await call(memory, { ...preview, selection: target })),
      { ...guidance, status: "found", match: "explicit" });
    assert.deepEqual(ownerBriefingPreview.parse(await call(memory, preview)),
      { ...guidance, status: "advisory", match: "advisory" });
  }
}

async function restrictions(call: RequestApi, jobId: string) {
  for (const query of ["?doc=guide", "?talk=" + talkId, "?job=" + jobId + "&file=private"])
    await call(api + query, undefined, 400, "Invalid Product lookup");
  for (const hash of ["#!job/" + jobId, "#" + id]) await call(link, { hash }, 400, "Invalid product link");
  await call(link + "?app=estio", { alias }, 400, "Invalid product link");
  await call(memory + "?app=estio", { action: "overview", target: selection }, 400, "Invalid product memory request");
  await call(memory, "{", 400, "Invalid product memory request");
  await call(memory, { action: "preview", ...first, selection: { ...selection, app: "substo" } },
    400, "Invalid product memory request");
  await call(memory, { action: "overview", target: { ...selection, revision: 2 } }, 409, "Product memory conflict");
  for (const input of [{ action: "talk", text: first.question }, { action: "talk-start", id: talkId, runId: "r" },
    { action: "pause", paused: false }, { action: "approve", id: jobId, revision: 1 },
    { action: "talk-archive", id: talkId }]) await call(api, input, 403);
  await call(api + "/product-identity", { action: "confirm-feature", id, revision, name: "Changed",
    primaryArea, app: "both", aliases: [], priorKeys: [] }, 403);
  await call(api + "/review-note-association", { action: "file", eventId: randomUUID(), changeId: randomUUID(),
    expectedRevision: 0, target: { id, revision }, disposition: "idea", reviewRef: "a".repeat(180) }, 403);
  await call(memory, { action: "write", target: readTarget("estio"), command: { action: "feedback",
    submissionId: "new-feedback", recordId: "new-record", eventId: "new-event", expectedRevision: 0,
    text: "Unsent", reason: "Private" } }, 403);
  for (const input of [{ action: "pending-decisions" }, { action: "recent-review-notes" },
    { action: "discussions", target: selection }]) await call(memory, input, 403);
}

async function denied(call: RequestApi) {
  await call(api, undefined, 403);
  await call(link, { alias }, 403);
  await call(memory, { action: "read", target: readTarget("estio") }, 403);
  await call(memory, { action: "overview", target: selection }, 403);
  await call(memory, { action: "preview", ...first, selection }, 403);
}

test("lookup-only owner API through TLS Caddy and next start", async t => {
  const bin = privateRuntime();
  const fixture = build(t, "lookup");
  const database = await buildTestDatabase(t, bin, true);
  const { db, sql } = database;
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  const url = database.url.replace("fixture@", "serving@");
  assert.ok(url.includes("serving@") && new URL(url).searchParams.get("host") === database.dir);
  await buildTestAdmin(t, database, "private-owner");
  sql("-c", "GRANT SELECT (realm, subject, state) ON access_request TO serving");
  const { state } = await seedLibraryDecisions(db);
  sql("-c", `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-owner','OWNER')`);
  await db.buildNode.create({ data: { id: "private-unconfirmed", spec: {
    name: "Unconfirmed", kind: "feature", app: "both", product: "studio", purpose: "Private",
    intent: "Private", journey: "Private", observed: "Private", sourceRefs: [], sourceRevision: "r1",
    freshness: "unknown", checks: [], coverage: "inferred",
  } } });

  // A normal workspace GET archives this conversation when it finds the completed job.
  const key = planKey(talkId, "r", 0);
  const spec = jobSpec.parse({ title: "private-task", reason: "Testing", outcome: "Checked", scope: ["lib/video.ts"],
    acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation",
    profileId: "auto", nodeIds: [], quality: 2, tools: ["git-read"], owner: "estio-build" });
  const plan = { runId: "r", items: [proposalDraft.parse(spec)], started: [key], at: "now" };
  const talk = await db.buildTalk.create({ data: { id: talkId, title: "private-title", plan,
    messages: [{ id: "message", role: "owner", text: "private-message", sent: true }] } });
  const job = await db.buildJob.create({ data: { key, spec, state: "done", checkpoint: { talkId } } });
  assert.ok(autoArchive({ state: talk.state, plan }, [job]));
  const snapshot = () => Promise.all([state(), db.$queryRaw`SELECT * FROM "User"`,
    db.buildReviewNoteAssociation.findMany(), db.buildReviewNote.findMany(),
    db.buildReviewTicket.findMany(), db.buildReviewLaunch.findMany(), db.buildReviewGuidanceConsent.findMany(),
    db.buildReviewGuidanceReview.findMany(), db.buildRoutingInbox.findMany(), db.buildRoutingAttempt.findMany(),
    db.buildRoutingReceipt.findMany()]);

  for (const slot of [3001, 3002] as const) {
    fixture.selectSlot(slot);
    for (const conflict of [false, true]) {
      await t.test(slot + (conflict ? " conflicting write switches" : " lookup alone"), async t => {
        if (await occupied(slot)) return t.skip("Loopback slot already in use");
        await startNext(t, fixture, slot, { ...fixture.env, DATABASE_URL: url, DIRECT_URL: url,
          PROCESS_ROLE: "web", DEARBUILD_OWNER_LOOKUP_ONLY: "1",
          ...(conflict && { DEARBUILD_OWNER_IDENTITY_ENABLED: "1", DEARBUILD_OWNER_MEMORY_ENABLED: "1",
            DEARBUILD_REVIEW_ENABLED: "1", DEARBUILD_REVIEW_ENVIRONMENT: "production",
            DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex") }) }, "default");
        const send = await client(t, fixture, slot);
        const before = await snapshot();
        await t.test("suspending the account blocks an existing owner session", async () => {
          const setState = (state: "active" | "suspended") => sql("-c",
            `UPDATE access_request SET state='${state}' WHERE realm='estio' AND subject='clerk'`);
          setState("suspended");
          try {
            const reply = await send(api, "", { "user-agent": "owner", cookie: "__session=fixture", origin: [] }, "GET");
            assert.equal(reply.status, 403);
            assert.deepEqual(JSON.parse(reply.body), { error: "Access requires approval" });
          } finally {
            setState("active");
          }
        });
        for (const agent of ["owner", "identical"]) {
          await t.test(agent, async () => {
            const call = requests(send, agent);
            await lookup(call);
            await restrictions(call, job.id);
            assert.deepEqual(await snapshot(), before);
          });
        }
        await denied(requests(send, "anonymous"));
        await denied(requests(send, "acting"));
        assert.deepEqual(await snapshot(), before);
        for (const [remove, restore] of [
          [`UPDATE "BuildProjectMember" SET role='REVIEWER'`, `UPDATE "BuildProjectMember" SET role='OWNER'`],
          [`UPDATE "User" SET "platformRole"='STANDARD'`, `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`],
        ]) {
          sql("-c", remove);
          try {
            const demoted = await snapshot();
            await denied(requests(send, "identical"));
            assert.deepEqual(await snapshot(), demoted);
          } finally {
            sql("-c", restore);
          }
        }
      });
    }
  }
});
