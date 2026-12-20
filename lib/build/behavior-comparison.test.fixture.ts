import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { behaviorComparisonFor, type BehaviorComparison } from "./behavior-comparison-api";
import { selection } from "./new-conversation.test.fixture";
import { BuildForbidden, getAdminProject } from "./project-access";

type Edition = BehaviorComparison["edition"];
const scope = (app: Edition) => ({ projectId: "estio-pilot", subject: { ...selection, app } });

// Git blob revisions work inside a source archive without a Git directory.
export function revisions() {
  function blob(path: string) {
    const bytes = readFileSync(path);
    return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  }
  return { sourceRevision: blob("lib/studio/library-import.ts"), testRevision: blob("lib/build/library-import-observation.test.fixture.ts") };
}
export type Measurement = ReturnType<typeof scope> & ReturnType<typeof revisions> & {
  kind: "local-studio-postgres";
  newRequest: { activeSources: number; returnedOriginal: boolean };
  notesRetained?: boolean;
  sameKeyRetry: { returnedSame: boolean; rowsUnchanged: boolean };
};

// Explicit fixture review of these exact records. An edit requires another review.
const estio = {
  projectId: "estio-pilot", subject: { id: "synthetic-import-video", revision: 3, app: "estio" as const },
  decision: { recordId: "estio-duplicate", revision: 4,
    text: "Reuse the existing source for a duplicate URL. Preserve human notes." },
  feedback: { recordId: "estio-feedback", revision: 1,
    text: "  I added the same URL twice.\r\nPlease keep the notes I typed on the first source.  " },
  source: "reuse", notes: "retained", retry: "unspecified",
};
const substo = {
  projectId: "estio-pilot", subject: { id: "synthetic-import-video", revision: 3, app: "substo" as const },
  decision: { recordId: "substo-duplicate", revision: 2,
    text: "Create a separate source for each import of a duplicate URL." },
  feedback: { recordId: "substo-feedback", revision: 1, text: "Keep repeated imports separate." },
  source: "separate", notes: "unspecified", retry: "unspecified",
};

export const reviewedSamples = { estio, substo };

export async function checkComparisons(t: TestContext, measured: Measurement[], session: { sessionStatus: string }) {
  const { readBehaviorComparison } = await import("./behavior-comparison");
  const actor = await getAdminProject();
  assert.ok(actor);
  const request = new Request("https://estio.co/dearbuild", { headers: { host: "estio.co" } });
  const current = revisions();
  const target = { ...scope("substo"), ...current };
  const [east, south, west] = measured;
  assert.equal(measured.length, 3);
  assert.deepEqual(east, west);
  const read = async (criteria: unknown = substo, observed: unknown = south) => {
    const result = await readBehaviorComparison(request, actor, target, criteria, observed);
    assert.ok(result);
    return result;
  };

  await t.test("the fresh request matches both Estio criteria and conflicts only with the Substo request for separate sources", async t => {
    for (const [criteria, data] of [[estio, east], [substo, south], [estio, west]] as const) {
      const edition = criteria.subject.app;
      const result = await readBehaviorComparison(request, actor, { ...scope(edition), ...current }, criteria, data);
      const sample = behaviorComparisonFor(edition, selection.revision).parse(result);
      const agreement = edition === "estio";
      assert.deepEqual(sample, {
        scenario: "library-video-import", edition, subjectRevision: 3, deployment: "unknown", liveBehavior: "unknown",
        guidance: { kind: "sample-decision", decisionRevision: agreement ? 4 : 2, feedbackRevision: 1 },
        test: { kind: "local-studio-postgres", sourceRevision: current.sourceRevision.slice(0, 12),
          testRevision: current.testRevision.slice(0, 12) },
        newRequest: {
          source: { preference: criteria.source, observed: "reuse", status: agreement ? "agreement" : "conflict" },
          notes: { preference: criteria.notes, observed: "retained", status: agreement ? "agreement" : "unspecified" },
        },
        sameKeyRetry: { preference: "unspecified", observed: "unchanged", status: "unspecified" },
        review: agreement ? "none" : "advisory",
      });
      t.diagnostic(JSON.stringify(sample));
    }
  });

  await t.test("stale, misbound and altered reviews cannot turn observations into preferences", async () => {
    for (const criteria of [null, estio, { ...substo, projectId: "other" },
      { ...substo, subject: { ...target.subject, revision: 2 } }, { ...substo, subject: { ...target.subject, id: "other" } },
      { ...substo, decision: { ...substo.decision, revision: 1 } }, { ...substo, decision: estio.decision },
      { ...substo, decision: { ...substo.decision, text: "Create a task" } },
      { ...substo, feedback: { ...substo.feedback, text: "Other comment" } }, { ...substo, feedback: estio.feedback },
      { ...substo, feedback: { ...substo.feedback, revision: 2 } }]) {
      const result = await read(criteria);
      assert.equal(result.guidance, null);
      assert.deepEqual(result.newRequest.source, { preference: "unavailable", observed: "reuse", status: "unavailable" });
      assert.equal(result.review, "none");
    }
    const partial = await read({ ...substo, source: undefined });
    assert.equal(partial.newRequest.source.status, "unavailable");
    assert.equal(partial.newRequest.notes.status, "unspecified");
    assert.equal(partial.review, "none");
  });

  await t.test("reject wrong provenance, edition, subject, project and stale test or source", async () => {
    for (const observed of [null, east, { ...south, projectId: "other" }, { ...south, kind: "source-impact" },
      { ...south, subject: { ...south.subject, revision: 4 } }, { ...south, subject: { ...south.subject, id: "other" } },
      { ...south, sourceRevision: "a".repeat(40) }, { ...south, testRevision: "b".repeat(40) }]) {
      const result = await read(substo, observed);
      assert.equal(result.test, null);
      assert.deepEqual(result.newRequest.source, { preference: "separate", observed: "unavailable", status: "unavailable" });
      assert.equal(result.review, "none");
    }
    for (const pin of [{ ...target, projectId: "other" }, { ...target, subject: { ...target.subject, revision: 2 } }])
      assert.equal(await readBehaviorComparison(request, actor, pin, substo, south), null);
  });

  await t.test("each criterion needs its own consistent evidence", async () => {
    for (const newRequest of [null, { activeSources: 1 }, { activeSources: 2, returnedOriginal: true },
      { activeSources: 1, returnedOriginal: false }]) {
      const result = await read(substo, { ...south, newRequest });
      assert.equal(result.newRequest.source.status, "unavailable");
      assert.equal(result.newRequest.notes.observed, "retained");
      assert.equal(result.sameKeyRetry.observed, "unchanged");
      assert.equal(result.review, "none");
    }
    const partial = await read(substo, { ...south, notesRetained: "private", sameKeyRetry: { returnedSame: true } });
    assert.equal(partial.newRequest.notes.status, "unavailable");
    assert.equal(partial.sameKeyRetry.status, "unavailable");
    assert.equal(partial.review, "advisory");
    const separate = await read(substo, { ...south, newRequest: { activeSources: 2, returnedOriginal: false } });
    assert.equal(separate.newRequest.source.status, "agreement");
    assert.equal(separate.review, "none");
  });

  await t.test("a session revoked during the read withholds the result", async () => {
    // The first abort check follows the initial session check. Revoke before the final check.
    let calls = 0;
    const changing = new Request(request);
    const signal = changing.signal;
    Object.defineProperty(changing, "signal", { get() {
      if (++calls === 1) session.sessionStatus = "revoked";
      return signal;
    } });
    try { await assert.rejects(readBehaviorComparison(changing, actor, target, substo, south), BuildForbidden); }
    finally { session.sessionStatus = "active"; }
    assert.equal(calls, 1);
  });

  await t.test("an issued actor cannot reuse an expired session", async () => {
    session.sessionStatus = "revoked";
    try { await assert.rejects(read(), BuildForbidden); }
    finally { session.sessionStatus = "active"; }
  });
}
