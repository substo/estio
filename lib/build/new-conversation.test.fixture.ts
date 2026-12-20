import type { TestContext } from "node:test";
import type { BriefingSearchQuery } from "./briefing-search";
import { profileSpec } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import { libraryBriefingCases, libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const projectId = "estio-pilot";
const profile = profileSpec.parse({
  id: "private-profile", enabled: true, model: "fake", provider: "fake", account: "default",
  billing: "subscription", options: {}, quotaBucket: "fixture", quality: 3, taskTypes: ["review"],
  tools: ["git-read"], dataScope: "estio-repository", concurrency: 1, maxAttempts: 1, fallbacks: [],
});
export const selection = { id: "synthetic-import-video", app: "estio", revision: 3 } as const;
export const first = { app: "estio", question: libraryBriefingCases.estio.text } as const;
export const confirmed = { ...first, selection };

// Shared by the owner recovery check and the first-question harness.
export async function seedLibraryDecisions(db: Awaited<ReturnType<typeof buildTestDatabase>>["db"]) {
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { writeOwnerMemory } = await import("./product-memory-store");
  const post = () => new Request("https://estio.co/api/build", {
    method: "POST", headers: { host: "estio.co", origin: "https://estio.co" },
  });
  const confirm = (id: string, name: string, revision = 1, aliases: string[] = []) =>
    confirmProductIdentity(post(), { action: "confirm-feature", id, revision, name,
      primaryArea: "Studio", app: "both", aliases, priorKeys: [] });
  async function feature(id: string, name: string) {
    await db.buildNode.create({ data: { projectId, id, spec: {
      name, kind: "feature", app: "both", product: "studio", purpose: "Save URL", intent: "Keep notes",
      journey: "Paste URL", observed: "private-observation", sourceRefs: [], sourceRevision: "r1",
      freshness: "unknown", checks: [], coverage: "inferred",
    } } });
    await confirm(id, name);
  }
  await feature(selection.id, "Add source");
  const submit = (app: "estio" | "substo", command: Parameters<typeof writeOwnerMemory>[1]["command"], nodeRevision = 2) =>
    writeOwnerMemory(post(), { target: { subjectId: selection.id, app, kind: "feature", nodeRevision }, command });
  for (const app of ["estio", "substo"] as const) {
    const feedbackRecordId = app + "-feedback", recordId = app + "-duplicate";
    await submit(app, { action: "feedback", expectedRevision: 0, recordId: feedbackRecordId, eventId: app + "-capture",
      submissionId: "private-" + app, text: app === "estio" ? libraryFeedback.text : "Keep repeated imports separate.", reason: "private-feedback" });
    await submit(app, { action: "draft", kind: "decision", expectedRevision: 0, recordId, eventId: app + "-draft",
      feedbackRecordId, feedbackRevision: 1, text: app === "estio" ? libraryRules.previous : libraryRules.substo,
      reason: "private-draft" });
    await submit(app, { action: "accept", expectedRevision: 1, recordId, eventId: app + "-accept",
      activeRevision: null, draftEventId: app + "-draft", reason: "First decision" });
  }
  const edit = { action: "edit", recordId: "estio-duplicate", expectedRevision: 2, feedbackRecordId: "estio-feedback",
    feedbackRevision: 1, text: libraryRules.current, eventId: "edit", reason: "private-edit" } as const;
  await submit("estio", edit);
  await submit("estio", { action: "supersede", recordId: edit.recordId, expectedRevision: 3, activeRevision: 2,
    draftEventId: "edit", eventId: "replace", reason: "Keep human notes intact." });
  await submit("estio", { ...edit, expectedRevision: 4, eventId: "pending", text: libraryRules.proposed });
  await confirm(selection.id, "Import video", 2, ["Add source"]);

  const state = () => Promise.all([
    db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } }), db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany(), db.buildControl.findMany(), db.buildRepository.findMany(), db.buildTalk.findMany(),
    db.buildJob.findMany(), db.buildProjectMember.findMany(),
  ]);
  return { feature, submit, state };
}

export async function questionFixture(t: TestContext, bin: string) {
  const fixture = await buildTestDatabase(t, bin);
  const { db, sql } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture, "private-owner");
  const { readNewConversationBriefing: read } = await import("./subject-briefing");
  const control = { profiles: [profile], worker: {
    catalog: [{ provider: "fake", model: "fake", name: "Synthetic" }], memory: ["private-worker-data"],
  } };
  await db.buildControl.create({ data: { projectId, ...control } });
  const { feature, submit, state } = await seedLibraryDecisions(db);
  await feature("editor", "Trim video");

  // No interactive session or implementation permission in the harness.
  session.userId = "";
  const expiresAtMs = Date.now() + 120_000;
  const enrollment = { enrollmentId: "private-enrollment", harnessId: "private-harness", environmentId: "private-env",
    harnessProjectId: "private-project", threadId: "private-thread", runId: "private-run", profile, projectId,
    repositoryId: inventoryRepository.id, repository: inventoryRepository.identity, base: "b".repeat(40), expiresAtMs };
  const owner = { internalUserId: admin.internalUserId, clerkUserId: admin.clerkUserId, projectId,
    questionId: "private-question" };
  function harness(query: BriefingSearchQuery = confirmed) {
    const intent = { ...owner, query };
    const operation = query.selection ? "read-guidance" : "review-selection";
    const grant = structuredClone({ grantId: "private-" + operation, operation, enrollment, intent, policyRevision: 1, expiresAtMs });
    return { enrollment: () => enrollment, intent: () => intent, authority: () => grant };
  }
  return { db, sql, admin, session, read, control, feature, submit, expiresAtMs, enrollment, harness, state };
}
