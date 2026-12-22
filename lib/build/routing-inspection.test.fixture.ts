import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { profileSpec } from "./contract";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import type { RoutingCandidate } from "./routing-inspection";
import { scanSources, sourceFileId } from "./scanner";
import type { InspectionAuthority, InspectionProbe } from "./talk-destination";
import { importVideo, preserveNotes } from "./test-fixtures/library-routing.test.data";
import { identity, syntheticCheckout } from "./test-fixtures/talk-checkout.test.fixture";

const event = { projectId: "estio-pilot", editionKey: "estio", eventId: preserveNotes.eventId } as const;
const selected = { ...event, classificationRevision: 1, subject: importVideo, talkId: "keep-notes" };
const search = { ...importVideo, id: "synthetic-search" };
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const at = "2026-12-19T13:00:00.000Z";
const profile = profileSpec.parse({
  id: "approved", provider: "fixture", model: "planner", account: "default", billing: "subscription",
  options: { reasoningEffort: "high" }, enabled: true, quotaBucket: "local", taskTypes: ["review"],
  tools: ["git-read"], dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [],
});
const denied = { status: "unavailable", destination: "denied", reason: "The discussion could not be verified." };

export async function inspectionFixture(t: TestContext, bin: string) {
  const { db, sql, pg, dir, socket, admin, request, session, blocked } = await reviewFixture(t, bin);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  const { inspectRoutingCandidate } = await import("./routing-inspection");
  const { readRoutingAssociationEvidence } = await import("./routing-association");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { associationEvidenceDigest, appendReviewNoteAssociation } = await import("./review-note-association-storage");
  const { readLibraryNoteFeatures } = await import("./review-note-features");
  const { reconcile } = await import("./store");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  const gate = "DEARBUILD_OWNER_MEMORY_ENABLED", saved = process.env[gate];
  t.after(() => { if (saved === undefined) delete process.env[gate]; else process.env[gate] = saved; });
  process.env[gate] = "1";
  const entry = { actor: admin, sessionId: session.sessionId, request: request({
    headers: { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "x-studio-tenant": null },
  }) };
  const { root, checkout, worktreePath, base, binding } = syntheticCheckout(t);
  const { projectId, editionKey, eventId } = event;
  const owner = { ...event, authorId: admin.internalUserId };
  run(`INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  const release = { revision: base, buildId: "fixture", fingerprint: "b".repeat(64), at, slot: "blue" } as const;
  const data = reviewNoteColumns(Buffer.from(JSON.stringify(preserveNotes)), {
    projectId, editionKey, reviewerId: owner.authorId, origin, environment: "production",
    sessionVerifier: "d".repeat(64), release,
  });
  assert.ok(data);
  const savedNote = await db.buildReviewNote.create({ data });
  await reconcile(admin.project, scanSources(base, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const pageSourceRevision = (page.spec as { sourceRevision: string }).sourceRevision;
  const targets = [importVideo, search];
  const links = targets.map(({ id }) => ({
    id: "contains-" + id, fromId: pageId, toId: id, kind: "contains" as const,
    evidence: { coverage: "confirmed" as const, source: "Owner described feature",
      revision: [pageId, page.revision, pageSourceRevision].join(":") },
  }));
  await db.buildNode.createMany({ data: targets.map(({ id, revision }, index) => ({
    projectId, id, revision, spec: {
      kind: "feature", coverage: "confirmed", naming: "owner", name: index ? "Search sources" : "Import video",
      purpose: "fixture", app: "estio", product: "studio", intent: "Keep notes", observed: "fixture",
      journey: "Test", sourceRefs: [], sourceRevision: "unobserved", freshness: "unknown", checks: [],
      productIdentity: { version: 1, primaryArea: "Studio",
        confirmations: [{ actorId: owner.authorId, at, revision: 2, aliases: [], priorKeys: [] }] },
    },
  })) });
  await db.buildEdge.createMany({ data: links.map(link => ({ ...link, projectId })) });
  const choices = await readLibraryNoteFeatures(eventId, entry);
  assert.ok(choices && !choices.partial);
  const review = { choices, links, pageId, pageRevision: page.revision, pageSourceRevision, inventoryHead: base };
  const fileUnder = (expectedRevision: number, target: typeof importVideo | typeof search | null, idea = false) =>
    appendReviewNoteAssociation(db, owner, { expectedRevision, changeId: randomUUID(), target: target && { id: target.id, revision: target.revision },
      disposition: idea ? "idea" : "request", reason: "private", evidenceDigest: associationEvidenceDigest(owner, review) }, review);
  await fileUnder(0, importVideo);

  const talk = { projectId, id: selected.talkId, threadId: "private-thread", state: "idle", base, profile,
    title: "Private", messages: [{ role: "owner", text: "Send now" }],
    plan: { at, subject: importVideo, items: [], runId: "", started: [] } };
  await db.buildTalk.create({ data: talk });
  const alternate = { ...profile, id: "other", model: "other" };
  const worker = { id: "mac", head: base, scannedAt: at,
    catalog: [profile, alternate].map(({ model, provider }) => ({ model, provider, name: model })) };
  const control = { profiles: [profile, alternate], revision: 7, worker };
  await db.buildControl.update({ where: { id: "build" }, data: control });
  const evidence = await readRoutingAssociationEvidence(entry, eventId);
  assert.ok(evidence);
  const receipt = { ...event, status: "accepted", recordedAt: savedNote.recordedAt.toISOString() } as const;

  const probes: unknown[][] = [], forbidden: PropertyKey[] = [];
  function fixture(target = talk, assignmentId = "a1") {
    const enrollment = structuredClone(binding);
    const assignment = {
      operation: "inspect", talkId: target.id, binding: structuredClone(binding), threadId: target.threadId,
      branch: "build/discuss", worktreePath, worktreeId: identity(worktreePath), base, latestRunId: "run-1",
      profile: structuredClone(profile), assignmentId, admissionId: "m1", expiresAtMs: Date.now() + 60000, policyRevision: 7,
    };
    const admission = { assignmentId, admissionId: "m1", expiresAtMs: assignment.expiresAtMs, policyRevision: 7,
      operation: "inspect", binding: structuredClone(binding) };
    const local: InspectionAuthority = {
      binding: () => enrollment, assignment: talkId => talkId === target.id ? assignment : null, admission: () => admission,
    };
    const metadata = {
      environmentId: "local", projectId: "project", threadId: target.threadId, branch: "build/discuss", worktreePath, checkout,
      providerInstanceId: "fixture", model: "planner", account: "default", billing: "subscription",
      options: { reasoningEffort: "high" }, tools: ["git-read"], latestRunId: "run-1", activeRunId: null,
      pendingRequestCount: 0, waitingForInput: false, archived: false, settled: false, snoozed: false, status: "completed",
      workerId: "mac", assignmentId, admissionId: "m1", profileId: "approved", canInspect: true, source: "planning",
    };
    const response = { observe: async (): Promise<unknown> => metadata };
    const probe = new Proxy<InspectionProbe>({
      capability: "talk-metadata-v1", async metadataOnly(...args) { probes.push(args); return response.observe(); },
    }, { get(target, prop, receiver) {
      if (!Object.hasOwn(target, prop)) { forbidden.push(prop); throw new Error("Forbidden operation"); }
      return Reflect.get(target, prop, receiver);
    } });
    const inspect = (input: RoutingCandidate = selected) => inspectRoutingCandidate(entry, input, local, probe);
    async function deny(expectedCalls = 0, input: RoutingCandidate = selected) {
      const count = probes.length;
      assert.deepEqual(await inspect(input), denied);
      assert.equal(probes.length - count, expectedCalls);
    }
    return { enrollment, assignment, admission, local, metadata, response, probe, inspect, deny };
  }

  const state = () => Promise.all([db.buildTalk.findMany({ orderBy: { id: "asc" } }), db.buildJob.findMany(), db.buildControl.findMany(),
    db.buildReviewNote.findMany(), db.buildReviewNoteAssociation.findMany(), db.buildRoutingInbox.findMany(),
    db.buildRoutingAttempt.findMany(), db.buildRoutingReceipt.findMany(), db.buildMemoryEvent.findMany()]);
  return { db, sql, request, pg, dir, socket, session, entry, event, blocked, network, inspectRoutingCandidate, run, root, worktreePath, base, fileUnder,
    search, selected, talk, profile, alternate, worker, control, evidence, receipt, probes, forbidden, fixture, state, denied };
}
