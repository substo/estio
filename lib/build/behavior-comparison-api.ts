import { z } from "zod";

const edition = z.enum(["estio", "substo"]);
const revision = z.number().int().positive().max(2147483647);
const shortRevision = z.string().regex(/^[0-9a-f]{12}$/);
const status = z.enum(["agreement", "conflict", "unavailable", "unspecified"]);

export function comparisonStatus(preference: string, observed: string): z.infer<typeof status> {
  if (preference === "unavailable" || observed === "unavailable") return "unavailable";
  if (preference === "unspecified") return "unspecified";
  return preference === observed ? "agreement" : "conflict";
}

function criterion<A extends string, B extends string>(a: A, b: B) {
  return z.object({
    preference: z.enum([a, b, "unspecified", "unavailable"]),
    observed: z.enum([a, b, "unavailable"]),
    status,
  }).strict();
}

// One feature and one accepted decision per edition in this pilot. Citations
// are local to this comparison. They are never selectors or access tokens.
const comparison = z.object({
  scenario: z.literal("library-video-import"), edition, subjectRevision: revision,
  deployment: z.literal("unknown"), liveBehavior: z.literal("unknown"),
  guidance: z.object({
    kind: z.literal("sample-decision"), decisionRevision: revision, feedbackRevision: z.literal(1),
  }).strict().nullable(),
  test: z.object({
    kind: z.literal("local-studio-postgres"), sourceRevision: shortRevision, testRevision: shortRevision,
  }).strict().nullable(),
  newRequest: z.object({
    source: criterion("reuse", "separate"), notes: criterion("retained", "changed"),
  }).strict(),
  sameKeyRetry: criterion("unchanged", "changed"),
  review: z.enum(["none", "advisory"]),
}).strict().refine(value => {
  const rows = [value.newRequest.source, value.newRequest.notes, value.sameKeyRetry];
  return rows.every(row => row.status === comparisonStatus(row.preference, row.observed) &&
    (value.guidance !== null || row.preference === "unavailable") &&
    (value.test !== null || row.observed === "unavailable")) &&
    (value.review === "advisory") === rows.some(row => row.status === "conflict");
});

export type BehaviorComparison = z.infer<typeof comparison>;

export function behaviorComparisonFor(app: BehaviorComparison["edition"], subjectRevision: number) {
  return comparison.refine(value => value.edition === app && value.subjectRevision === subjectRevision);
}
