// Test entry only. One synthetic filing, one submission, one acceptance, then read-only lookup.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { Page } from "playwright";
import { guidancePath, sharePath } from "@/lib/auth/host-routing-policy";
import { ownerBriefingPreview } from "@/lib/build/briefing-preview-api";
import { approvalGate, reviewReads } from "@/lib/build/review-guidance-admission.test.fixture";
import {
  reviewRequest, reviewSuccess, reviewReceiptFor, shareRequest, shareSuccess, shareReceiptFor,
} from "@/lib/build/review-guidance-api";
import { fixtureKeys, guidanceReviewFixture } from "@/lib/build/review-guidance.test.fixture";
import { readReviewNoteRequest, recentReviewNotesRequest } from "@/lib/build/review-history-api";
import { webFixture } from "@/lib/build/serving-review-evidence.test.fixture";
import { lookupOnly, runTrial, trialMode, type TrialHandler } from "./local-trial.test.fixture";
import { ownerSession } from "./offline-owner.test.fixture";
import { ownerRecords, question } from "./owner-lookup-journey.test.fixture";

const interactive = trialMode("--check-decision", "--decision");
const memory = "POST /api/build/product-memory";
const share = "POST /api/build/review-guidance-share";
const review = "POST /api/build/review-guidance";
const label = "Offline · Disposable sample data · Local approvals only";
const sample = {
  comment: "My test video appears twice in the Library after I pasted its address again.",
  goal: "Keep my private sample annotations together.",
};
type Step = "write" | "pending" | "accepted" | "lookup";

function documentFor(step: Step) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>DearBuild · Offline decision trial</title><link rel="stylesheet" href="/fixture.css">
    <style>
      #trial { position:sticky; top:0; z-index:60; padding:8px; background:#123e36; color:white;
        text-align:center; font:600 14px/1.4 system-ui; pointer-events:none }
      .fm-dialog { max-height:calc(100dvh - 8rem) }
      /* Omit the unrelated filing and delivery column. The request boundary independently rejects these actions. */
      [aria-label="Saved comment"] .grid:has(> .border-t) { grid-template-columns:1fr }
      [aria-label="Saved comment"] .grid > .border-t,
      [aria-label="Saved comment"] fieldset .fm-check + .fm-check,
      body:not([data-step="write"]) [aria-label="Current filing"] button,
      body:not([data-step="write"]) main > .write,
      body:not([data-step="pending"]) main > .pending,
      body:not([data-step="accepted"]) main .accepted { display:none }
    </style>
    <body spellcheck="false" data-step="${step}"><header id="trial">${label}</header>
    ${step === "lookup" ? '<p style="padding:12px;text-align:center">Read only · Open Product. Choose Estio. Ask about Add source. Expand Reason and citations.</p>' : ""}
    <div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`;
}

async function prepare(t: TestContext) {
  const web = await webFixture(t);
  const fixture = await guidanceReviewFixture(t, process.env.DEARBUILD_TEST_PG_BIN!, sample);
  const { shareDeps, release, add, fileUnder, db } = fixture;
  const gate = await approvalGate(t, fixture);
  await gate.install();
  await web.publish(release, { ...release, slot: "green" });
  assert.equal(await fileUnder(add), 1);
  delete process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
  delete process.env.DEARBUILD_ASSOCIATION_REVIEW_KEY;
  const { guidanceHandler } = await import("@/lib/build/review-guidance-http");
  const guidance = {
    share: guidanceHandler(sharePath, shareDeps),
    review: guidanceHandler(guidancePath, { ...reviewReads, client: gate.client, proofClient: gate.proofClient,
      originals: shareDeps.originals, proofs: fixtureKeys("trial-proof") }),
  };
  assert.equal(await db.buildReviewNote.count(), 1);
  assert.equal(await db.buildReviewNoteAssociation.count(), 1);
  assert.equal(await db.buildMemoryEvent.count(), 0);
  assert.equal((await db.buildControl.findFirstOrThrow()).paused, true);
  assert.equal(gate.setup(`SELECT NOT has_function_privilege('estio_guidance_share','public.build_review_guidance(jsonb)','EXECUTE')
    AND NOT has_table_privilege('estio_guidance_review','"BuildMemoryEvent"','INSERT')
    AND NOT has_table_privilege('estio_guidance_proof','"BuildMemoryEvent"','INSERT')
    AND NOT has_function_privilege('estio_guidance_review','review_admission.close_gate()','EXECUTE')`), "t");
  return { ...fixture, guidance };
}

async function session(t: TestContext) {
  return ownerSession(t, () => prepare(t));
}
type Owner = Awaited<ReturnType<typeof session>>;

function rehearsal({ fixture, dispatch }: Owner) {
  const { eventId, sql } = fixture;
  const lookup = lookupOnly(dispatch);
  let step: Step = "write";
  let confirmation: unknown;
  let frozen: string[] | undefined;
  const records = () => ownerRecords(sql);
  const writable = new Set(["public.BuildMemoryEvent", "public.BuildReviewGuidanceConsent",
    "public.BuildReviewGuidanceReview", "guidance_evidence.original", "guidance_evidence.issuance", "guidance_evidence.claim"]);
  const protectedRows = () => records().filter(line => !writable.has(line.split("|", 1)[0]));
  const before = protectedRows();
  const handle: TrialHandler = async (call, page) => {
    const { key, body } = call;
    if (step === "lookup") return lookup(call, page);
    if (!body) return;
    const value: unknown = JSON.parse(body);
    if (key === "POST /trial/lookup" && step === "accepted" && body === "{}") {
      delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
      delete process.env.DEARBUILD_REVIEW_ENABLED;
      process.env.DEARBUILD_OWNER_LOOKUP_ONLY = "1";
      step = "lookup";
      frozen = records();
      return { status: 200, text: "{}" };
    }
    if (key === memory) {
      const note = readReviewNoteRequest.safeParse(value);
      if (recentReviewNotesRequest.safeParse(value).success || (note.success && note.data.eventId === eventId))
        return dispatch(key, call, 200);
      return;
    }
    if (key !== review && key !== share) return;
    const parsed = (key === share ? shareRequest : reviewRequest).safeParse(value);
    if (!parsed.success) return;
    const input = parsed.data;
    const target = "reviewed" in input ? input.reviewed : input;
    if (target.eventId !== eventId) return;
    if (input.action === "pending") return dispatch(review, call, 200);
    if (input.action === "recover" || (key === share ? step !== "write" : step !== "pending")) return;
    if (input.action === "preview" && input.outcome !== "accept") return;
    if (input.action === "confirm" && !isDeepStrictEqual(input, confirmation)) return;
    // The owner handlers independently verify consent, actor, filing, evidence and freshness.
    const result = await dispatch(key, call, [200, 400, 403, 409, 503]);
    confirmation = undefined;
    if (result.status !== 200) return result;
    if (input.action === "review") {
      const preview = shareSuccess.parse(result.output);
      assert.ok(preview?.status === "review");
      confirmation = { action: "confirm", consent: "share-with-project", reviewed: preview.reviewed, reviewRef: preview.reviewRef };
    } else if (input.action === "preview") {
      const preview = reviewSuccess.parse(result.output);
      assert.ok(preview?.status === "preview");
      confirmation = { action: "confirm", consent: "publish-review-reason", reviewed: preview.reviewed };
    } else {
      if (input.consent === "share-with-project") {
        assert.ok(shareReceiptFor(input).parse(result.output));
        step = "pending";
      } else {
        assert.ok(reviewReceiptFor(input).parse(result.output));
        step = "accepted";
      }
      await page.evaluate(value => { document.body.dataset.step = value; }, step);
    }
    return result;
  };
  return {
    handle, html: () => documentFor(step),
    finish() {
      assert.deepEqual(protectedRows(), before);
      if (frozen) assert.deepEqual(records(), frozen);
      if (!interactive) assert.equal(step, "lookup");
    },
  };
}

async function verify(page: Page, { db, fixture, post }: Owner) {
  const { eventId, add, original } = fixture;
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const press = (name: string) => button(name).press("Enter");
  const field = (name: string) => page.getByRole("textbox", { name, exact: true });
  const feedback = "A repeated import splits my notes.";
  const rule = "Reuse the existing source for a duplicate video URL. Keep all human notes.";
  const reason = "The annotations belong together.";
  const hidden = [sample.comment, sample.goal, eventId, original.captureBinding, original.requestFingerprint,
    "Private-reason", "Private-outcome", "consentId", "reviewRef", "submissionId"];
  function privateCheck(value: unknown) {
    const serialized = JSON.stringify(value, (_, v) => typeof v === "bigint" ? String(v) : v);
    for (const text of hidden) assert.ok(!serialized.includes(text), "Private capture escaped");
  }
  async function counts(events: number, consents: number, reviews: number) {
    assert.deepEqual(await Promise.all([db.buildMemoryEvent.count(), db.buildReviewGuidanceConsent.count(),
      db.buildReviewGuidanceReview.count(), db.buildJob.count(), db.buildTalk.count(), db.buildRoutingInbox.count(),
      db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count(), db.buildGuidancePermit.count()]),
      [events, consents, reviews, 0, 0, 0, 0, 0, 0]);
  }
  async function blocked(path: string, input: object) {
    assert.equal(await page.evaluate(async ({ path, input }) => {
      try {
        await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
        return false;
      } catch { return true; }
    }, { path, input }), true, path);
  }
  async function noGuidance() {
    const selection = { app: "estio", id: add, revision: 2 };
    const query = { action: "preview", app: "estio", question };
    const unselected = ownerBriefingPreview.parse(await post(memory, query));
    assert.deepEqual([unselected.status, unselected.reason, unselected.match], ["review", "weak", "none"]);
    const pending = ownerBriefingPreview.parse(await post(memory, { ...query, selection }));
    assert.partialDeepStrictEqual(pending, { status: "unknown", reason: "no-accepted-memory", subject: selection,
      scopes: [{ app: "estio", accepted: [], omitted: 0 }, { app: "both", accepted: [], omitted: 0 }] });
    privateCheck(pending);
  }
  assert.equal(await page.evaluate(() => "dearBuildFixture" in window || navigator.onLine), false);
  await counts(0, 0, 0);
  await noGuidance();
  for (const [path, action] of [["", "talk"], ["/worker", "claim"], ["/product-identity", "confirm-feature"],
    ["/review-note-association", "file"], ["/product-memory", "write"], ["/product-memory", "preview-review-note-routing"],
    ["/review-guidance", "confirm"], ["/review-guidance-share", "confirm"]]) await blocked("/api/build" + path, { action });
  await blocked("/trial/lookup", {});
  await press("Saved comments");
  await dialog.getByRole("button", { name: /^Library page/ }).press("Enter");
  await dialog.getByText(sample.comment).waitFor();
  assert.equal(await dialog.getByRole("button", { name: /delivery|filing|compare/i }).count(), 0);
  await press("Project guidance");
  await dialog.getByText("No pending proposals found.").waitFor();
  await press("Write project submission");
  const fields = [["Project feedback", feedback], ["Feedback reason", "Keep one set of notes."],
    ["Proposed decision", rule], ["Decision reason", "Avoid duplicate imports."]];
  for (const [name, text] of fields) {
    assert.equal(await field(name).inputValue(), "");
    await field(name).fill(text);
  }
  const sharing = page.waitForResponse(response => response.url().endsWith(sharePath));
  await press("Preview submission");
  const shared = shareSuccess.parse(await (await sharing).json());
  assert.ok(shared?.status === "review");
  const { reviewed, reviewRef } = shared;
  await blocked(sharePath, { action: "confirm", reviewed, reviewRef });
  await blocked(sharePath, { action: "confirm", consent: "share-with-project", reviewRef,
    reviewed: { ...reviewed, decision: { ...reviewed.decision, text: "Changed after preview." } } });
  await button("Share with project").waitFor();
  assert.deepEqual(await dialog.locator("dd:visible").allTextContents(), fields.map(([, text]) => text));
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.ok(await page.locator("#trial").evaluate(el => el.getBoundingClientRect().top === 0));
  await counts(0, 0, 0);
  await press("Share with project");
  await dialog.getByText("Submission saved. Check pending proposals below.").waitFor();
  await counts(2, 1, 0);
  await blocked("/trial/lookup", {});
  await noGuidance();
  await dialog.locator("summary").filter({ hasText: "Add source · Pending" }).press("Enter");
  await press("Review proposal");
  assert.equal(await dialog.getByRole("radio", { checked: true }).count(), 0);
  assert.equal(await field("Project review reason").inputValue(), "");
  await dialog.getByRole("radio", { name: "Accept proposal" }).press("Space");
  await field("Project review reason").fill(reason);
  const reviewing = page.waitForResponse(response => response.url().endsWith(guidancePath));
  await press("Preview review");
  const reviewedProposal = reviewSuccess.parse(await (await reviewing).json());
  assert.ok(reviewedProposal?.status === "preview");
  await blocked(guidancePath, { action: "confirm", reviewed: reviewedProposal.reviewed });
  await blocked(guidancePath, { action: "confirm", consent: "publish-review-reason",
    reviewed: { ...reviewedProposal.reviewed, reason: "Changed after preview." } });
  await button("Confirm acceptance").waitFor();
  await dialog.getByText(reason, { exact: true }).waitFor();
  await counts(2, 1, 0);
  await noGuidance();
  await press("Confirm acceptance");
  await dialog.getByText("Acceptance saved.").waitFor();
  assert.equal(await button("Write project submission").count(), 0);
  await counts(3, 1, 1);
  privateCheck(await db.buildMemoryEvent.findMany());
  const consent = await db.buildReviewGuidanceConsent.findFirstOrThrow({ include: { review: true } });
  assert.equal(consent.eventId, eventId);
  assert.ok(consent.review);
  hidden.push(consent.consentId, consent.consentDigest, consent.review.reviewDigest);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await press("Switch to lookup only");
  await press("Product");
  await field("Question").waitFor();
  await blocked(guidancePath, { action: "pending", eventId });
  await blocked(sharePath, { action: "confirm", consent: "share-with-project", reviewRef, reviewed });
  await blocked("/api/build/product-memory", { action: "read-review-note", eventId });
  await blocked("/api/build/product-memory", { action: "write" });
  await page.reload();
  await press("Product");
  await field("Question").waitFor();
  assert.equal(await button("Saved comments").count(), 0);
  const edition = page.getByRole("combobox", { name: "Edition", exact: true });
  const preview = page.getByRole("region", { name: "Ask a question" });
  await edition.selectOption("estio");
  await field("Question").fill(question);
  const response = page.waitForResponse(r => r.url().endsWith("/api/build/product-memory"));
  await press("Preview guidance");
  const answer = ownerBriefingPreview.parse(await (await response).json());
  assert.ok(answer.status === "advisory");
  const cite = { app: "estio", subjectId: add };
  assert.deepEqual(answer.scopes[0].accepted, [{ kind: "decision", text: rule, reason,
    citation: { ...cite, recordId: reviewed.decision.recordId, revision: 2 },
    feedbackCitation: { ...cite, recordId: reviewed.feedback.recordId, revision: 1 } }]);
  privateCheck(answer);
  await preview.getByText(rule, { exact: true }).waitFor();
  await preview.locator("summary").filter({ hasText: "Reason and citations" }).press("Enter");
  await preview.getByText(reason, { exact: true }).waitFor();
  for (const [title, revision, text] of [["Accepted revision", 2, rule], ["Original feedback", 1, feedback]] as const) {
    await preview.getByRole("button", { name: `Open ${title} · Estio · revision ${revision} ·` }).press("Enter");
    const history = page.getByRole("region", { name: "Estio decisions and feedback" });
    await history.getByText("Cited revision").waitFor();
    await history.getByText(text, { exact: true }).waitFor();
    privateCheck(await page.locator("body").textContent());
    await press("Close history");
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.setViewportSize({ width: 1440, height: 844 });
  await edition.selectOption("substo");
  await press("Preview guidance");
  await preview.getByText(/The match was weak/).waitFor();
  assert.equal(await preview.getByText(rule).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1440);
  await counts(3, 1, 1);
}

test("offline Estio decision rehearsal", async t => {
  const owner = await session(t);
  const trial = rehearsal(owner);
  try {
    await runTrial(t, {
      interactive, ...trial, contents: 'import "./app/(main)/dearbuild/local-decision-trial.test.fixture";',
      ready: page => page.getByRole("button", { name: "Saved comments" }).waitFor(),
      verify: page => verify(page, owner),
    });
  } finally {
    trial.finish();
  }
});
