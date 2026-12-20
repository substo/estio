import "server-only";
import { z } from "zod";
import { behaviorComparisonFor, comparisonStatus, type BehaviorComparison } from "./behavior-comparison-api";
import { id } from "./contract";
import { pinOwnerLookup } from "./owner-lookup";
import type { BuildAdmin } from "./project-access";
import { withBriefingSnapshot, type DirectBriefing } from "./subject-briefing";
import { talkSubject } from "./talk-subject";

const scope = z.object({ projectId: id, subject: talkSubject }).strict();
const gitRevision = z.string().regex(/^[0-9a-f]{40}$/);
const target = scope.extend({ sourceRevision: gitRevision, testRevision: gitRevision });
type Target = z.infer<typeof target>;
const record = z.object({ recordId: id, revision: talkSubject.shape.revision, text: z.string().min(1).max(4000) }).strict();
const review = scope.extend({
  decision: record, feedback: record,
  // Missing or malformed criteria differ from a reviewed absence of preference.
  source: z.unknown(), notes: z.unknown(), retry: z.unknown(),
});
const measurement = target.extend({
  kind: z.literal("local-studio-postgres"),
  newRequest: z.unknown(), notesRetained: z.unknown(), sameKeyRetry: z.unknown(),
});
const fresh = z.object({ activeSources: z.number().int(), returnedOriginal: z.boolean() }).strict();
const retry = z.object({ returnedSame: z.boolean(), rowsUnchanged: z.boolean() }).strict();

function sameScope(a: z.infer<typeof scope>, b: Target) {
  return a.projectId === b.projectId && a.subject.id === b.subject.id &&
    a.subject.app === b.subject.app && a.subject.revision === b.subject.revision;
}

function reviewedCriteria(pin: Target, input: unknown, briefing: Awaited<ReturnType<DirectBriefing>>) {
  const parsed = review.safeParse(input);
  if (!parsed.success || !sameScope(parsed.data, pin) || briefing.status !== "found") return null;
  const criteria = parsed.data;
  const decisions = briefing.scopes.flatMap(s => s.accepted).filter(unit => unit.kind === "decision");
  if (decisions.length !== 1) return null;
  const [unit] = decisions;
  function matches(expected: z.infer<typeof record>, actual: Pick<typeof unit, "citation" | "text">) {
    const cite = actual.citation;
    return cite.projectId === pin.projectId && cite.subjectId === pin.subject.id && cite.app === pin.subject.app &&
      cite.recordId === expected.recordId && cite.revision === expected.revision && actual.text === expected.text;
  }
  if (!matches(criteria.decision, unit) || !matches(criteria.feedback, unit.feedback)) return null;
  return { criteria, citation: { kind: "sample-decision", decisionRevision: unit.citation.revision,
    feedbackRevision: unit.feedback.citation.revision } };
}

function observe(pin: Target, input: unknown) {
  const parsed = measurement.safeParse(input);
  if (!parsed.success || !sameScope(parsed.data, pin) || parsed.data.sourceRevision !== pin.sourceRevision ||
      parsed.data.testRevision !== pin.testRevision) return null;
  const { kind, sourceRevision, testRevision, newRequest, notesRetained, sameKeyRetry } = parsed.data;
  const added = fresh.safeParse(newRequest);
  const repeated = retry.safeParse(sameKeyRetry);
  // A contradictory count and identity cannot support either outcome.
  const source = !added.success ? "unavailable" :
    added.data.activeSources === 1 && added.data.returnedOriginal ? "reuse" :
    added.data.activeSources === 2 && !added.data.returnedOriginal ? "separate" : "unavailable";
  return {
    citation: { kind, sourceRevision: sourceRevision.slice(0, 12), testRevision: testRevision.slice(0, 12) },
    source,
    notes: typeof notesRetained !== "boolean" ? "unavailable" : notesRetained ? "retained" : "changed",
    retry: !repeated.success ? "unavailable" :
      repeated.data.returnedSame && repeated.data.rowsUnchanged ? "unchanged" : "changed",
  };
}

function compare(input: unknown, observed = "unavailable", choices: readonly string[]) {
  const preference = typeof input === "string" && (input === "unspecified" || choices.includes(input))
    ? input : "unavailable";
  return { preference, observed, status: comparisonStatus(preference, observed) };
}

/** Disconnected server experiment. All three inputs come from the private test harness.
 * Never accept a browser-supplied review, test result or revision pin. */
export async function readBehaviorComparison(request: Request, actor: BuildAdmin, selection: Target,
  reviewed: unknown, measured: unknown): Promise<BehaviorComparison | null> {
  const { check } = await pinOwnerLookup(request, async () => actor);
  const parsed = target.safeParse(selection);
  if (!parsed.success) return null;
  const pin = parsed.data;
  const result = await withBriefingSnapshot(async (_tx, projectId, direct) => {
    if (projectId !== pin.projectId) return null;
    const briefing = await direct(pin.subject);
    if (!("subject" in briefing) || briefing.subject?.kind !== "feature") return null;
    const approval = reviewedCriteria(pin, reviewed, briefing);
    const test = observe(pin, measured);
    const source = compare(approval?.criteria.source, test?.source, ["reuse", "separate"]);
    const notes = compare(approval?.criteria.notes, test?.notes, ["retained", "changed"]);
    const sameKeyRetry = compare(approval?.criteria.retry, test?.retry, ["unchanged", "changed"]);
    const { app, revision } = pin.subject;
    return behaviorComparisonFor(app, revision).parse({
      scenario: "library-video-import", edition: app, subjectRevision: revision,
      deployment: "unknown", liveBehavior: "unknown",
      guidance: approval?.citation ?? null, test: test?.citation ?? null,
      newRequest: { source, notes }, sameKeyRetry,
      review: [source, notes, sameKeyRetry].some(row => row.status === "conflict") ? "advisory" : "none",
    });
  }, actor);
  await check();
  return result && "scenario" in result ? result : null;
}
