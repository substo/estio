import {z} from "zod";
import {featureId, primaryArea, productName} from "../contract";
import {withhold} from "../briefing-safety";
import type {FeatureOutcome} from "../thread-recall";

const label=productName.refine(name=>!withhold(name) && !/[\p{Cc}\p{Cf}]/u.test(name));
const identity=z.object({
  name:label, area:primaryArea, app:z.enum(["estio","substo","both"]),
  page:z.string().max(180).regex(/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/),
}).strict();
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const pageFeatureReview=identity.extend({digest,id:featureId});
const request=z.object({key:z.string().min(1).max(1200)}).strict();
export const pageFeatureRequest=z.discriminatedUnion("action",[
  request.extend({action:z.literal("review-page-feature")}),
  request.extend({action:z.literal("confirm-page-feature"),digest}),
]);
export type PageFeatureInput=z.infer<typeof pageFeatureRequest>;
export type PageIdentity=z.infer<typeof identity>;

export function pageIdentity(o:Pick<FeatureOutcome,"area"|"app"|"feature"|"featureId"|"featurePage"|"status"|"edition"> & {citations:readonly unknown[]}){
  if(o.featureId || !o.featurePage || !o.citations.length ||
    (o.status!=="implemented" && o.status!=="deployed")) return;
  // A report about both brands inside a private thread stays private.
  const app=o.app==="project"?o.edition:o.app;
  const parsed=identity.safeParse({name:o.feature,area:o.area,app,page:o.featurePage});
  return parsed.success?parsed.data:undefined;
}
