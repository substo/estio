import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { Page } from "playwright";
import { ownerBriefingPreview } from "../../lib/build/briefing-preview-api";
import { origin, type reviewFixture } from "../../lib/build/review-authority.test.fixture";
import { scanSources, sourceFileId } from "../../lib/build/scanner";

type Seed = Awaited<ReturnType<typeof reviewFixture>>;

export async function provisionGuidance(t: TestContext, seed: Seed) {
  const { sharingEvidence } = await import("../../lib/build/review-guidance.test.fixture");
  const { approvalGate } = await import("../../lib/build/review-guidance-admission.test.fixture");
  const sharing = await sharingEvidence(t, seed);
  const gate = await approvalGate(t, { ...seed, sharing, release: {
    revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64),
    at: "2026-12-19T13:00:00.123456+00:00", slot: "blue",
  } });
  await gate.install();
  await gate.close();
  seed.sql("-c", "ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner REVOKE EXECUTE ON FUNCTIONS FROM serving");
  seed.sql("-c", "SET ROLE fixture_owner", "-f", "scripts/build/guidance-access.sql");
  seed.sql("-c", `GRANT EXECUTE ON FUNCTION guidance_evidence.lock_project(), guidance_evidence.lock_owner(text),
      guidance_evidence.receipt(uuid) TO estio_guidance_review;
    REVOKE EXECUTE ON FUNCTION fixture_project(),fixture_owner_lock(text),fixture_receipt(uuid) FROM estio_guidance_review;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO estio_review_app;
    GRANT UPDATE ON "User","BuildProjectMember","BuildOrigin","BuildEdition" TO estio_review_app;
    GRANT INSERT,DELETE,UPDATE ON "BuildReviewTicket","BuildReviewLaunch" TO estio_review_app;
    GRANT INSERT ON "BuildReviewNote" TO estio_review_app;`);
  const secret = () => randomBytes(32).toString("hex");
  const ring = (id: string) => ({ active: { id, hex: secret() }, verifyOnly: [] });
  async function checkIngress() {
    const sample = () => gate.client.$queryRaw`SELECT review_admission.sample_guidance() AS sample`;
    await assert.rejects(sample(), /Admission unavailable/);
    seed.sql("-c", "SET ROLE fixture_owner", "-f",
      "prisma/migrations/20261222130000_dearbuild_guidance_ingress/migration.sql");
    assert.deepEqual(await sample(), [{ sample: null }]);
    const ingress = "review_admission.claim_ingress(text,text,bigint)";
    seed.sql("-c", "GRANT EXECUTE ON FUNCTION " + ingress + " TO estio_guidance_review");
    await assert.rejects(sample(), /Admission unavailable/);
    seed.sql("-c", "REVOKE EXECUTE ON FUNCTION " + ingress + " FROM estio_guidance_review");
    assert.deepEqual(await sample(), [{ sample: null }]);
  }
  return { app: gate.app, checkIngress, env: {
    DEARBUILD_OWNER_FILING_ENABLED: "1", DEARBUILD_OWNER_GUIDANCE_ENABLED: "1",
    DEARBUILD_GUIDANCE_ENABLED: "1", DEARBUILD_ASSOCIATION_REVIEW_KEY: secret(),
    DEARBUILD_GUIDANCE_KEYS: JSON.stringify({ share: secret(), review: secret(), proof: secret(),
      preview: secret(), originals: ring("original-1"), proofs: ring("proof-1") }),
  } };
}

export async function seedFeature({ admin, request }: Seed) {
  const old = process.env;
  process.env = { ...old, DEARBUILD_OWNER_IDENTITY_ENABLED: "1", DEARBUILD_OWNER_MEMORY_ENABLED: "1" };
  try {
    const { reconcile } = await import("../../lib/build/store");
    const { confirmProductIdentity } = await import("../../lib/build/product-identity-store");
    const file = "app/(main)/studio/(tenant)/library/page.tsx";
    await reconcile(admin.project, scanSources(process.env.REVIEW_TREE!, [file], () => "fixture"));
    return await confirmProductIdentity(request({ url: origin + "/api/build/product-identity", headers: {
      "x-studio-tenant": null, "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
    } }), { action: "create-feature-from-page", id: "feature-" + randomUUID(), app: "both", primaryArea: "Studio",
      pageId: sourceFileId(file), pageRevision: 1, name: "Add source", purpose: "Import a video from a URL" }, admin);
  } finally { process.env = old; }
}

const decision = "Reuse the existing source for repeated URLs.";
const feedback = "A repeated URL can duplicate a source.";
const approval = "Preserve human annotations.";
const reason = "Private filing rationale";
const outcome = "Private filing outcome";

export async function verifyGuidance(page: Page, tab: Page | undefined, sql: Seed["sql"],
  target: Awaited<ReturnType<typeof seedFeature>>) {
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const press = (name: string) => page.getByRole("button", { name, exact: true }).press("Enter");
  const field = (name: string) => dialog.getByRole("textbox", { name, exact: true });
  const read = (query: string) => sql("-Atc", query).toString().trim();
  function check(filed: number, shared: number, approved: number) {
    const tables = ["BuildReviewNote", "BuildReviewNoteAssociation", "BuildReviewGuidanceConsent",
      "BuildReviewGuidanceReview", "BuildMemoryEvent", "BuildRoutingInbox", "BuildChatTurn", "BuildTalk", "BuildJob"];
    const counts = read("SELECT " + tables.map(name => '(SELECT count(*) FROM "' + name + '")').join(","));
    assert.deepEqual(counts.split("|").map(Number), [1, filed, shared, approved, 2 * shared + approved, 0, 0, 0, 0]);
  }
  async function original() {
    await press("Saved comments");
    await dialog.getByRole("button", { name: /Add source in the Library header/ }).press("Enter");
    await dialog.getByText("Keep my notes", { exact: true }).waitFor();
  }
  if (tab) {
    await tab.getByRole("button", { name: "Save comment" }).press("Enter");
    await tab.getByText("Comment saved.").waitFor();
    await tab.getByRole("button", { name: "Done", exact: true }).press("Enter");
    await tab.getByText(/Review stopped/).waitFor();
    await tab.close();
    check(0, 0, 0);
  }
  const note = () => read('SELECT row_to_json(n) FROM "BuildReviewNote" n');
  const before = note();
  await original();
  if (tab) {
    await press("Review filing");
    const filing = dialog.getByRole("region", { name: "Comment filing" });
    await filing.getByRole("radio", { name: /^Add source/ }).press("Space");
    await filing.getByRole("radio", { name: /^Request/ }).press("Space");
    await field("Why (optional)").fill(reason);
    await field("Intended result (optional)").fill(outcome);
    await press("Confirm filing");
    await filing.getByText("Change 1 was saved.").waitFor();
    check(1, 0, 0);
    await page.reload();
    await original();
  }
  await press("Project guidance");
  if (tab) {
    await press("Write project submission");
    for (const [label, value] of [["Project feedback", feedback], ["Feedback reason", "Prevent confusion."],
      ["Proposed decision", decision], ["Decision reason", "Retain the source."]]) {
      assert.equal(await field(label).inputValue(), "");
      await field(label).fill(value);
    }
    await press("Preview submission");
    await dialog.getByRole("button", { name: "Share with project" }).waitFor();
    check(1, 0, 0);
    await press("Share with project");
    await dialog.getByText("Submission saved. Check pending proposals below.").waitFor();
    check(1, 1, 0);
  } else {
    const row = dialog.locator("details").filter({ hasText: decision });
    await row.locator("summary").press("Enter");
    await row.getByRole("button", { name: "Review proposal" }).press("Enter");
    assert.equal(await dialog.getByRole("radio", { checked: true }).count(), 0);
    await dialog.getByRole("radio", { name: "Accept proposal" }).press("Space");
    await field("Project review reason").fill(approval);
    await press("Preview review");
    await dialog.getByRole("button", { name: "Confirm acceptance" }).waitFor();
    check(1, 1, 0);
    await press("Confirm acceptance");
    await dialog.getByText("Acceptance saved.").waitFor();
    check(1, 1, 1);
  }
  for (const app of ["estio", "substo"]) {
    const preview = ownerBriefingPreview.parse(await page.evaluate(async selection => {
      const response = await fetch("/api/build/product-memory", {
        method: "POST", redirect: "error", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "preview", app: selection.app, question: "Can I repeat a URL?", selection }),
      });
      if (!response.ok || response.headers.get("cache-control") !== "private, no-store")
        throw Error("Preview unavailable " + response.status);
      return response.json();
    }, { id: target.id, revision: target.revision, app }));
    assert.ok("scopes" in preview);
    const rules = preview.scopes.flatMap(scope => scope.accepted);
    if (!tab && app === "estio") {
      assert.equal(rules.length, 1);
      const citation = { app, subjectId: target.id };
      const [feedbackId, draftId, approvedId] = read(
        'SELECT "recordId" FROM "BuildMemoryEvent" ORDER BY position'
      ).split("\n");
      assert.equal(approvedId, draftId);
      assert.notEqual(feedbackId, approvedId);
      assert.partialDeepStrictEqual(rules[0], { text: decision, reason: approval,
        citation: { ...citation, recordId: approvedId, revision: 2 },
        feedbackCitation: { ...citation, recordId: feedbackId, revision: 1 } });
    } else {
      assert.equal(preview.status, "unknown");
      assert.deepEqual(rules, []);
    }
    assert.doesNotMatch(JSON.stringify(preview), /Keep my notes|Avoid duplicate imports|Private filing/);
  }
  check(1, 1, tab ? 0 : 1);
  assert.equal(note(), before);
}
