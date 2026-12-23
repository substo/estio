import { z } from "zod";

// The guard uses UTC with either six fractional digits or none.
// Check the calendar without rounding the captured string to JS milliseconds.
export const publication = z.object({
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  buildId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  slot: z.enum(["blue", "green"]),
  at: z.string().regex(/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{6})?\+00:00$/).refine(at => {
    const date = new Date(at);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === at.slice(0, 19);
  }),
}).strict();

export type Publication = Readonly<z.infer<typeof publication>>;

// Compare UTC instants at the guard's precision. Date.parse alone can put a
// publication and an earlier test, approval or owner check in the same bucket.
export function instant(at: string) {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/.exec(at);
  if (!match || new Date(at).toISOString().slice(0, 19) !== match[1]) throw new Error("Invalid release time");
  return match[1] + "." + (match[2] ?? "").padEnd(6, "0");
}

// The canonical prebuild can write the bare digest. The inline deploy writes
// one LF. Compare against the validated publication without trimming input.
export function matchesSourceFile(raw: string, expected: Publication) {
  return raw === expected.fingerprint || raw === expected.fingerprint + "\n";
}
