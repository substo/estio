import { z } from "zod";
import { brief } from "./onboard";
import type { ownerWork } from "./work";

const label=z.string().min(1).max(500).regex(/^[^\x00-\x1f]+$/);
const report=z.discriminatedUnion("status",[
  z.object({status:z.literal("missing")}).strict(),
  z.object({status:z.literal("different-commit")}).strict(),
  z.object({status:z.enum(["reported-pass","reported-failure"]),check:label}).strict(),
]);
export const questionContext=brief.pick({outcome:true,success:true}).extend({
  name:label,purpose:label,
  registrations:z.array(z.object({outcome:label,latestCheck:report}).strict()).max(3),
  partial:z.boolean(),
}).strict();
export type QuestionContext=z.infer<typeof questionContext>;

// The console reads one exact feature. A registration is evidence of a
// request, never proof that its thread is active or its result was released.
export function projectQuestionContext(
  project:z.infer<typeof brief>,feature:{name:string;purpose:string;version:number},
  decision:number,revision:string,work:Awaited<ReturnType<typeof ownerWork>>,
):QuestionContext {
  const matches=work.items.filter(({basis})=>
    basis?.current && basis.version===feature.version && basis.number===decision);
  return questionContext.parse({
    outcome:project.outcome,success:project.success,name:feature.name,purpose:feature.purpose,
    registrations:matches.slice(0,3).map(({outcome,evidence})=>({
      outcome,
      latestCheck:!evidence ? {status:"missing"} : evidence.commit!==revision ? {status:"different-commit"} :
        {status:evidence.passed?"reported-pass":"reported-failure",check:evidence.check},
    })),
    partial:work.partial || matches.length>3,
  });
}
