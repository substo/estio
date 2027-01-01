import { z } from "zod";
import { externalId } from "./thread-identity";

export const workReleaseHeader = "x-dearbuild-work-release";
const head = z.string().regex(/^[a-f0-9]{40}$/);
const token = z.string().regex(/^[a-f0-9]{64}$/);
export const releaseAction = z.enum(["review-release","queue-release"]);
export const releaseCandidate = z.object({
  branch:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.\/-]{0,159}$/),
  head, base:head, binding:token,
  commits:z.number().int().nonnegative(), files:z.number().int().nonnegative(),
  job:z.object({id:z.number().int().positive().safe(),state:z.enum([
    "queued","claimed","deploying","verifying","held","blocked","failed","accepted",
  ])}).strict().optional(),
}).strict();
export type ReleaseCandidate=z.infer<typeof releaseCandidate>;
export function canQueue(candidate:ReleaseCandidate){
  // A reconciled deployment failure can occur after the canonical merge.
  if(candidate.job?.state==="failed") return true;
  return candidate.commits>0 && candidate.files>0 && (!candidate.job || candidate.job.state==="blocked");
}
export const releaseRecord=z.object({
  source:z.enum(["app","external"]), id:externalId, version:token, threadRevision:z.string().uuid(), checked:z.number().int().positive(),
  report:releaseCandidate.nullable(),
}).strict();
export type ReleaseRecord=z.infer<typeof releaseRecord>;
