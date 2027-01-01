import {threadKnowledge,sectionKnowledge,outcomeSchema} from "./thread-knowledge";
import {externalId} from "./thread-identity";
import {archivePage,archiveTicket,workLinks} from "./thread-pages";
export {parseThreadLink} from "./thread-identity";
import { z } from "zod";

export const coverageHeader="x-dearbuild-coverage";
export const backgroundHeader="x-dearbuild-background";
export const backgroundLimit=8;
const disposition=z.enum(["resolved","dismissed"]);
export const trackingHeader = "x-dearbuild-track";
const uuid = z.string().uuid().regex(/^[0-9a-f-]+$/);
const edition = z.enum(["estio","substo","project"]);
const label = z.string().min(1).max(320).regex(/^[^\x00-\x1f\x7f]+$/);
const taskFields = {
  outcome:z.enum(["open","blocked","review","done"]),
  note:z.string().max(1200).regex(/^[^\x00]*$/)
};
const selected = {threadId:externalId, revision:uuid};
export const linkedPlans = z.object({
  items:z.array(z.object({id:uuid,title:z.string().max(90),app:z.enum(["estio","substo"])}).strict()).max(50),
  more:z.boolean(),
}).strict();
export const trackingRequest = z.object({
  action:z.literal("tracked"),
  command:z.discriminatedUnion("kind",[
    z.object({kind:z.literal("recall"),app:z.enum(["estio","substo"]).optional()}).strict(),
    z.object({kind:z.literal("recent"),app:z.enum(["estio","substo"]).optional()}).strict(),
    z.object({kind:z.literal("follow-ups"),...selected,app:z.enum(["estio","substo"]).optional()}).strict(),
    z.object({kind:z.literal("detail"),summaryOnly:z.literal(true).optional(),threadId:externalId,cursor:z.number().int().min(-1)}).strict(),
    z.object({kind:z.literal("archive"),...selected}).strict(),
    z.object({kind:z.literal("file"),...selected,app:z.enum(["estio","substo"])}).strict(),
    z.object({kind:z.literal("link"),...selected,app:z.enum(["estio","substo"]),links:workLinks}).strict(),
    z.object({kind:z.literal("list")}).strict(),
    z.object({kind:z.literal("add"),threadId:externalId,app:edition,environment:uuid.optional()}).strict(),
    z.object({kind:z.literal("analyze"),...selected}).strict(),
    z.object({kind:z.literal("background"),...selected,mode:z.enum(["start","stop"])}).strict(),
    z.object({kind:z.literal("coverage"),...selected,mode:z.enum(["restart","continue"])}).strict(),
    z.object({kind:z.literal("review"),...selected,index:z.number().int().min(0).max(63),state:disposition.nullable()}).strict(),
    z.object({kind:z.literal("refresh"),...selected}).strict(),
    z.object({kind:z.literal("remove"),...selected}).strict(),
    z.object({kind:z.literal("update"),...selected,...taskFields}).strict(),
  ])
}).strict();
export type TrackCommand = z.infer<typeof trackingRequest>["command"];
// T3 activity is evidence of a returned lookup, never proof the model
// followed it. No query, result, tool arguments, item ID or run ID is stored.
const lookupResult=z.enum(["returned","empty"]);
export const lookupCheck=z.object({
  run:z.number().int().positive(),partial:z.boolean(),
  estio:lookupResult.optional(),substo:lookupResult.optional()
}).strict();
export type LookupCheck=z.infer<typeof lookupCheck>;
export const threadSnapshot = z.object({
  context:lookupCheck.optional(),
  environment:uuid, title:label, model:label, branch:label.nullable(),
  status:z.enum(["idle","preparing","queued","starting","running","waiting","completed","interrupted","failed","cancelled","rolled_back"]),
  background:z.number().int().nonnegative().optional(), waiting:z.boolean().optional(),
  pullRequests:z.number().int().nonnegative().optional(),
  pending:z.number().int().nonnegative(), runs:z.number().int().nonnegative(),
  recent:z.array(z.object({ordinal:z.number().int().positive(),status:label,at:z.string().datetime({offset:true})}).strict()).max(12).optional(),
  pinned:z.boolean().optional(), settled:z.boolean(), snoozed:z.boolean(),
  updated:z.string().datetime({offset:true})
}).strict().refine(s=>!s.context || s.context.run===s.runs,"Context check belongs to another run");

type Snapshot=z.infer<typeof threadSnapshot>;
function runStart(snapshot:Snapshot) {
  const latest=snapshot.recent?.filter(run=>run.ordinal===snapshot.runs);
  if(snapshot.status==="rolled_back" || latest?.length!==1 || latest[0].status==="rolled_back") return;
  return latest[0].at;
}

// The activity window can move past a lookup during a long run. A refresh
// can also lose its stable page while the agent is writing. Keep observations
// only within the locked owner's thread and the same identifiable run.
export function retainRunLookups(previous:unknown, next:Snapshot):Snapshot {
  const before=threadSnapshot.safeParse(previous).data;
  if(!before?.context ||
    before.environment!==next.environment || before.runs!==next.runs ||
    Date.parse(next.updated)<Date.parse(before.updated)) return next;
  // hasMore=false describes the available activity, not every past observation.
  // Only an explicit result (including "empty") can replace an edition's receipt.
  const estio=next.context?.estio ?? before.context.estio;
  const substo=next.context?.substo ?? before.context.substo;
  if(estio===next.context?.estio && substo===next.context?.substo) return next;
  const start=runStart(next);
  if(!start || start!==runStart(before)) return next;
  return {...next,context:{run:next.runs,estio,substo,partial:true}};
}

export const trackingList = z.array(z.object({
  oneTime:z.literal(true).optional(),
  background:z.number().int().min(-1).max(backgroundLimit).optional(),
  progress:threadKnowledge.nullish(),review:z.array(disposition.nullable()).max(64).optional(),
  historical:z.boolean().optional(),processing:z.boolean().optional(),knowledge:threadKnowledge.nullish(),analysis:z.enum(["queued","failed"]).nullish(),
  ...selected,...taskFields,app:edition, snapshot:threadSnapshot.nullable(),
  requested:z.string().datetime().nullable(),checked:z.string().datetime().nullable()
}).strict());
export type TrackedThread = z.infer<typeof trackingList>[number];

// Work and Product must agree about the run that supplied a summary.
// A metadata refresh can advance the timestamp without changing the run.
export function matchesCompletedRun(s:Snapshot|null|undefined,k:{runs:number;updated:string}|null|undefined) {
  return !!s && !!k && s.status==="completed" && !s.waiting && !s.background && !s.pending &&
    s.runs===k.runs && Date.parse(s.updated)>=Date.parse(k.updated);
}
export const namingHints=z.array(outcomeSchema.pick({area:true,feature:true,topic:true})).max(32);
export const trackTicket = z.object({previous:sectionKnowledge.optional(),inspect:externalId,environment:uuid.optional(),archive:archiveTicket.optional(),claim:uuid,hints:namingHints.optional(),analyze:z.string().datetime({offset:true}).optional(),analysisRuns:z.number().int().positive().optional()}).strict();
export const trackResult = trackTicket.omit({previous:true}).extend({action:z.literal("tracked-result"),page:archivePage.optional(),knowledge:sectionKnowledge.optional(),snapshot:threadSnapshot.nullable()}).strict();
