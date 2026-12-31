import {z} from "zod";

// Positions are local T3 message positions. They are never derived from run counts.
const line=z.string().min(1).max(320).regex(/^[^\x00-\x1f\x7f]+$/);
const citation={position:z.number().int().nonnegative(),text:line};
const finding=z.object(citation).strict();
// Evidence only. A model cannot create or approve a Product record.
// Keep pages relative to the project. Routes can only be opened after
// independent resolution in the build's source graph.
const label=z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f\x7f<>]+$/);
const route=z.string().max(180).regex(/^\/(?:[A-Za-z0-9_\[\]-]+(?:\/[A-Za-z0-9_\[\]-]+)*)?$/);
export const outcomeSchema=z.object({
  featureId:z.string().regex(/^pilot-20261220-[a-z0-9-]{1,90}$/).nullable(),
  area:label,feature:label,topic:label,screens:z.array(label).max(4).optional(),pages:z.array(route).max(4),
  edition:z.enum(["estio","substo","both","unknown"]),
  status:z.enum(["idea","planned","implemented","deployed","uncertain"]),
  summary:z.string().trim().min(1).max(1000).regex(/^[^\x00-\x1f\x7f]+$/),
  position:citation.position,
  // A concrete choice (e.g. a provider), and explicitly retired choices.
  // Never infer supersession from the order the analysis jobs finished.
  value:label.nullable(),replaces:z.array(label).max(4)
}).strict();
export type ExtractedOutcome=z.infer<typeof outcomeSchema>;
// This bounds one relay response. The server keeps all validated sections.
export const analysisNotice=z.enum(["source","legacy","stages","decisions","open","requests","releases"]);
export type AnalysisNotice=z.infer<typeof analysisNotice>;
export const outcomeLimit=128;
const count=z.number().int().nonnegative();
export const threadCoverage=z.object({
  source:count,owner:count,assistant:count,agent:count,system:count,
  excluded:count,included:count,shortened:count,
  section:count.positive(),sections:count.positive(),fingerprint:z.string().regex(/^[0-9a-f]{64}$/),
  unmatched:z.array(count).max(32),releases:z.array(count).max(32),
  commits:z.array(z.string().regex(/^[0-9a-f]{9,40}$/)).max(32),
  limited:z.boolean()
}).strict();
export type ThreadCoverage=z.infer<typeof threadCoverage>;
export const threadBrief=z.object({
  intent:finding,
  decisions:z.array(finding.extend({reason:line.nullable()})).max(12),
  stages:z.array(finding).max(10),
  open:z.array(finding).max(6),
  outcomes:z.array(outcomeSchema).max(outcomeLimit).optional()
}).strict();
export type ThreadBrief=z.infer<typeof threadBrief>;
// Timestamps come from T3 metadata. They are never model output.
export const messageDates=z.array(z.object({
  position:z.number().int().nonnegative(),at:z.string().datetime({offset:true})
}).strict()).optional();
export const threadKnowledge=threadBrief.extend({
  outcomes:z.array(outcomeSchema).optional(),messageDates,coverage:threadCoverage.optional(),
  notices:z.array(analysisNotice).max(7).optional(),
  updated:z.string().datetime({offset:true}), analyzed:z.string().datetime(),
  runs:z.number().int().positive(),messages:z.number().int().positive(), ownerMessages:z.number().int().nonnegative(),agentBrief:z.literal(true).optional(),
  partial:z.boolean(),model:z.literal("gpt-6.2-sol")
}).refine(k=>{
  if(k.ownerMessages>k.messages || (!k.ownerMessages && (!k.agentBrief || k.decisions.length))) return false;
  const c=k.coverage;
  const bound=(c?.section??1)*outcomeLimit;
  if((k.outcomes?.length??0)>bound || (k.messageDates?.length??0)>23+bound) return false;
  return !c || (c.source===c.owner+c.assistant+c.agent+c.system && c.source===k.messages+c.excluded &&
    c.owner>=k.ownerMessages && c.included+c.shortened<=k.messages && c.section<=c.sections &&
    (c.section<c.sections || c.included===k.messages) && k.partial===(c.section<c.sections || c.limited));
});
export type ThreadKnowledge=z.infer<typeof threadKnowledge>;

// The Mac never needs earlier outcome text to analyze the next section.
// A claim still has the same byte and item limits as a single pass.
export const sectionKnowledge=threadKnowledge.refine(k=>
  (k.outcomes?.length??0)<=outcomeLimit && (k.messageDates?.length??0)<=23+outcomeLimit);

export function needsCoverage(k:ThreadKnowledge) {
  return !k.coverage || (k.coverage.limited && (!k.notices?.length || k.notices.includes("legacy")));
}

export function mergeReports(previous:ThreadKnowledge|undefined,next:ThreadKnowledge) {
  if(!previous?.outcomes?.length) return next;
  if(!next.outcomes) throw Error("Missing section outcomes");
  // Collapse a repeated citation only if the claim itself agrees. One
  // message can describe several changes to the same topic.
  const reports=new Map<string,ExtractedOutcome>();
  for(const item of [...previous.outcomes,...next.outcomes]){
    const key=JSON.stringify([item.position,item.featureId??[item.area,item.feature],item.edition,item.topic,
      item.status,item.value,item.replaces,item.summary]);
    const old=reports.get(key);
    reports.set(key,old?{...item,pages:[...new Set([...old.pages,...item.pages])].slice(0,4),
      screens:[...new Set([...(old.screens??[]),...(item.screens??[])])].slice(0,4)}:item);
  }
  const outcomes=Array.from(reports.values()).sort((a,b)=>a.position-b.position);
  const keep=new Set([next.intent,...next.decisions,...next.stages,...outcomes].map(r=>r.position));
  const dates=new Map((previous.messageDates??[]).map(d=>[d.position,d]));
  for(const d of next.messageDates??[]){
    if(dates.has(d.position) && dates.get(d.position)!.at!==d.at) throw Error("Source date changed");
    dates.set(d.position,d);
  }
  const messageDates=Array.from(dates.values()).filter(d=>keep.has(d.position));
  return threadKnowledge.parse({...next,outcomes,messageDates});
}
