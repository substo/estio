import { z } from "zod";
import { id } from "../contract";

const revision=z.string().regex(/^[0-9a-f]{40}$/);
const instant=z.string().datetime({precision:3});
const fingerprint=z.string().regex(/^[0-9a-f]{64}$/);
export const atlasRequest=z.discriminatedUnion("action",[
  z.object({action:z.literal("review-atlas")}).strict(),
  z.object({action:z.literal("import-atlas"),sourceId:id,fingerprint}).strict(),
]);
export type AtlasRequest=z.infer<typeof atlasRequest>;

const location=z.string().min(1).max(400).regex(/^[a-zA-Z0-9._@()[\]/-]+$/);
export const observation=z.object({
  repositoryId:z.literal("estio-repository"),sourceId:id,scanRevision:revision,asOf:instant,
  analyzedAt:instant,sourceRevision:revision,ageMs:z.number().int().nonnegative(),
  route:location.nullable(),sourcePath:location.nullable(),
  status:z.enum(["unchanged","possible-move","missing","unknown"]),
  confidence:z.enum(["high","medium","low"]),
  freshness:z.enum(["current","stale","unknown"]),
  scanDigest:z.enum(["match","mismatch","unknown"]),
  issues:z.array(z.string().regex(/^[a-z-]{1,60}$/)).max(20),
  candidate:z.object({route:location,sourcePath:location,uncertainImports:z.boolean()}).strict().nullable(),
}).strict().refine(row=>Date.parse(row.asOf)-Date.parse(row.analyzedAt)===row.ageMs && !!(row.route||row.sourcePath));

export const atlasReview=z.object({
  pending:z.array(z.object({observation,fingerprint}).strict()).max(100),
  withheld:z.array(z.object({sourceId:id,reason:z.enum(["ambiguous","incomplete","already-recorded"])}).strict()).max(100),
  saved:z.array(z.object({observation,recordedAt:instant}).strict()).max(500),
}).strict().refine(value=>{
  const ids=[...value.pending,...value.saved].map(item=>item.observation.sourceId);
  return new Set(ids).size===ids.length;
});
export type AtlasReview=z.infer<typeof atlasReview>;
