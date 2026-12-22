import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { id, productName } from "./contract";
import { revisionRequest, type Workflow } from "./chat-task";

const citation=z.object({
  app:z.enum(["estio","substo","both"]), projectId:id, subjectId:id, recordId:id,
  revision:z.number().int().positive(),
}).strict();
const words=z.string().max(8192).refine(s=>!!s.trim() && !/[\0\uD800-\uDFFF]/u.test(s));
const unit=z.object({
  kind:z.enum(["decision","goal"]), text:words, reason:words, citation,
  feedbackCitation:citation.extend({revision:z.literal(1)}),
}).strict();
const context=z.object({
  status:z.literal("review"), reason:z.literal("shared-overlap"), match:z.literal("explicit"),
  subject:z.object({id,revision:z.number().int().positive(),app:z.enum(["estio","substo"]),
    kind:z.enum(["feature","process"]),scope:z.literal("both"),name:productName}).strict(),
  scopes:z.array(z.object({app:citation.shape.app,accepted:z.array(unit).min(1).max(8),omitted:z.literal(0)}).strict()).length(2),
  openWork:z.object({status:z.enum(["verified","unknown"])}),
  release:z.object({status:z.literal("unknown")}).strict(), incomplete:z.literal(true),
}).strict();

type Plan={id:string; status:string; evidence:string; app:string; workflow:Workflow|null};
type Product={productId:string|null;revision?:number|null};

// A decision on compatibility applies only to the exact complete pair of
// journals for this turn. Never choose a winning scope, even for equal text.
export function reviewScopes(project:string, product:Product, turn:Plan) {
  const w=turn.workflow;
  if (turn.status!=="answered" || !product.productId || !w?.result || w.stage!=="plan" ||
      !revisionRequest(w) || w.guidanceChanged || !w.guidance?.review || w.guidance.match!=="explicit" ||
      w.guidance.difference) return;
  const block=/\n<dearbuild-evidence>\n([^\n]+)\n<\/dearbuild-evidence>$/.exec(turn.evidence);
  if (!block) return;
  let raw:unknown;
  try { raw=JSON.parse(block[1]); } catch { return; }
  const parsed=context.safeParse(raw);
  if (!parsed.success) return;
  const {subject,scopes}=parsed.data;
  if (subject.app!==turn.app || subject.id!==product.productId || subject.revision!==product.revision ||
      subject.name!==w.guidance.label || scopes[0].app!==subject.app || scopes[1].app!=="both") return;
  const reasons:string[]=[];
  for (const scope of scopes) {
    const seen=new Set<string>();
    for (const rule of scope.accepted) {
      if (seen.has(rule.citation.recordId) || [rule.citation,rule.feedbackCitation].some(ref=>
        ref.projectId!==project || ref.subjectId!==subject.id || ref.app!==scope.app)) return;
      seen.add(rule.citation.recordId);
      reasons.push(rule.reason);
    }
  }
  if (reasons.length!==w.guidance.count) return;
  const version=createHash("sha256").update(JSON.stringify([
    "review-scopes-v1",project,turn.id,w.head,w.guidance.version,block[1],
  ])).digest("hex");
  return {version,reasons};
}
