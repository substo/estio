import {featureOutcomes, outcomeIdentity, type recallSources} from "./thread-recall";
import {matchesCompletedRun, type TrackedThread} from "./tracked-threads";
import type {ExtractedOutcome} from "./thread-knowledge";

type Edition="estio"|"substo";
type Sources=ReturnType<typeof recallSources.parse>;
type Placement={
  label:string;
  reason:string;
  topicKey?:string;
  accounted?:true;
  attention?:"review"|"pending";
  retry?:true;
  destination?:Edition|"here";
};
export type Verification={
  state:"checking"|"verified"|"review"|"empty"|"unavailable"|"pending";
  label:string;
  rows:Placement[];
};

export function outcomeView(item:TrackedThread, outcome:ExtractedOutcome, edition?:Edition) {
  const app=outcome.edition;
  if(app==="both" || app==="unknown") return "here";
  if(item.app!=="project" && item.app!==app) return "conflict";
  return edition && edition!==app ? app : "here";
}

export function canCheckProduct(item:TrackedThread,edition:Edition|undefined,newer:boolean) {
  const k=item.knowledge;
  return !!k?.outcomes?.length && !newer && !item.requested && !item.analysis && !item.progress &&
    (!k.coverage || k.coverage.section===k.coverage.sections) && matchesCompletedRun(item.snapshot,k) &&
    k.outcomes.some(o=>outcomeView(item,o,edition)==="here");
}

// Each row must match the exact Work analysis before using the server's
// private feature bindings. Never match a title or a message position alone.
export function checkProduct(item:TrackedThread,edition:Edition|undefined,newer:boolean,
  sources:Sources|undefined,error=false):Verification {
  const k=item.knowledge;
  if(!k?.outcomes?.length) return {state:"empty",label:k?.outcomes?"No outcomes found":"No outcomes yet",rows:[]};
  const source=sources?.find(row=>row.threadId===item.threadId && row.environment===item.snapshot?.environment &&
    row.app===item.app && k.analyzed===row.analyzed && k.updated===row.updated);
  const projected=source?.outcomes?.map(({binding,featurePage,...report})=>report);
  const current=source && JSON.stringify(projected)===JSON.stringify(k.outcomes);
  const canCheck=canCheckProduct(item,edition,newer);
  const eligible=k.outcomes.some(o=>outcomeView(item,o,edition)==="here");
  const topics=canCheck && current?featureOutcomes(sources!,edition,""):[];
  const rows=k.outcomes.map((itemReport,i):Placement=>{
    const view=outcomeView(item,itemReport,edition);
    if(view==="conflict") return {label:"Work only",reason:"Work only · This thread is limited to "+(item.app==="estio"?"Estio":"Substo")+"."};
    if(view!=="here") return {label:"Other edition",reason:"Outside the selected edition.",destination:view};
    if(!canCheck) return {label:"Pending",reason:"Check again after the latest run and analysis finish."};
    if(error) return {retry:true,label:"Not checked",reason:"Product could not load. Retry the check."};
    if(!sources) return {label:"Checking",reason:"Looking for this report in Product."};
    if(!current) return {retry:true,label:"Not verified",reason:"Product has no matching analysis for this run. Refresh Work and try again."};
    const identity=outcomeIdentity(source.outcomes![i],source);
    if(!identity) return {label:"Work only",reason:"The feature or edition could not be matched within this thread’s access."};
    // Reports can move from Current into History when another thread
    // replaces a choice. A summary or older revision never counts as a hit.
    const match=(row:typeof topics[number]["citations"][number])=>row.source===source && row.outcomeIndex===i;
    const direct=topics.find(topic=>topic.citations.some(match));
    const retained=topics.filter(topic=>topic.history.some(match));
    const topic=direct??retained.find(t=>t.status===itemReport.status)??retained[0];
    if(!topic) return {retry:true,label:"Not found",reason:"Product did not return this report in the selected edition."};
    // Product can keep an exact report while withholding a current answer.
    // Record delivery independently of whether that answer needs review.
    const counted={topicKey:topic.key,destination:"here" as const,accounted:true as const};
    if(topic.status==="uncertain") return topic.citations.length
      ? {...counted,attention:"review",label:"Needs review",reason:"Product saved this report. Check the conflicting or uncertain evidence in Sources and history."}
      : {...counted,attention:"pending",retry:true,label:"Pending",reason:"Product saved this report in history. A related thread changed. Check again after its next analysis."};
    if(!direct) return topic.citations.some(hit=>hit.text===itemReport.summary)
      ? {...counted,label:"Combined",reason:"Product shows a matching report once and keeps this source in history."}
      : {...counted,label:"In history",reason:"Product keeps this earlier report under Sources and history."};
    if(topic.status==="idea" || topic.status==="planned")
      return {...counted,label:topic.status==="idea"?"Idea":"Planned",reason:"Product lists this proposal separately from delivered work."};
    if(topic.citations.length>1) return {...counted,label:"Combined",reason:"Product shows this with other reports on the same topic."};
    return {...counted,label:"Current",reason:"Product cites this report in its current account."};
  });
  const count=rows.filter(row=>row.accounted).length;
  const review=rows.filter(row=>row.attention==="review").length;
  const pending=rows.filter(row=>row.attention==="pending").length;
  const state=!canCheck ? eligible?"pending":"review"
    :error?"unavailable":!sources?"checking":count===rows.length && !review && !pending?"verified":"review";
  const label=state==="checking"?"Checking Product…":state==="pending"?"Waiting for analysis":state==="unavailable"?"Check failed":
    review || pending ? [count+" of "+rows.length+" in Product",
      review && review+(review===1?" needs review":" need review"),
      pending && pending+" awaiting an update"].filter(Boolean).join(" · "):
    count+" of "+rows.length+" accounted for";
  return {state,label,rows};
}
