import { z } from "zod";
import { id } from "./contract";
import { comparisonStatus } from "./behavior-comparison-api";

const at = z.string().datetime();
const citation = z.object({ recordId:id, revision:z.number().int().positive() }).strict();
export const checkCriteria = z.object({
  source: z.enum(["reuse","separate","unspecified"]),
  notes: z.enum(["retained","changed","unspecified"]),
  retry: z.enum(["unchanged","changed","unspecified"]),
}).strict();

export const libraryCheck = z.object({
  scenario:z.literal("library-video-import"), status:z.literal("sampled"), checkedAt:at,
  release:z.string().regex(/^[0-9a-f]{40}$/), test:z.string().regex(/^[0-9a-f]{40}$/),
  edition:z.enum(["estio","substo"]), scope:z.enum(["estio","substo","both"]),
  decision:citation, feedback:citation, criteria:checkCriteria,
  observed:z.object({
    source:z.enum(["reuse","separate"]), notes:z.enum(["retained","changed"]), retry:z.enum(["unchanged","changed"]),
  }).strict(),
}).strict().refine(c => c.scope === "both" || c.scope === c.edition);
export type LibraryCheck = z.infer<typeof libraryCheck>;
export function differences(check: LibraryCheck) {
  return (["source","notes","retry"] as const).filter(key =>
    comparisonStatus(check.criteria[key],check.observed[key]) === "conflict");
}
