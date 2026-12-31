import {createHash} from "node:crypto";
import {z} from "zod";
import type {ThreadKnowledge} from "../../lib/build/thread-knowledge";
import {externalRoot,launchId} from "../../lib/build/thread-identity";
import {sensitive as sensitiveLine} from "../../lib/build/briefing-safety";
import {redact} from "./thread-pages";

export type Read=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type Message={position:number;role:"owner"|"assistant"|"launch";text:string;part?:number};
const page=z.object({
  thread:z.object({projectId:z.string(),threadId:z.string(),runCount:z.number().int().positive(),status:z.literal("completed"),link:z.string(),updatedAt:z.string(),
    parentThreadId:z.null(),archived:z.literal(false),createdBy:z.enum(["user","agent"]),readOnly:z.literal(false).nullish(),
    activeRunId:z.null().optional(),queuedMessageCount:z.literal(0).nullish(),waitingForInput:z.literal(false).nullish(),
    pendingRequestCount:z.literal(0).optional(),blockedOnThreadWait:z.literal(false).nullish(),
    pendingBackgroundTasks:z.array(z.unknown()).max(0).nullish()}).passthrough(),
  items:z.array(z.object({itemId:z.string().optional(),updatedAt:z.string().nullish(),sourceThreadId:z.string(),position:z.number().int().nonnegative(),visibility:z.string(),
    type:z.string(),createdBy:z.string().nullable(),creationSource:z.string().nullable(),text:z.string().nullish(),
    senderThreadId:z.string().nullish(),subagentId:z.string().nullish(),textTruncated:z.boolean(),status:z.string(),
    nextTextOffset:z.number().int().nonnegative().nullish()})).max(100),
  hasMore:z.boolean().optional(),nextPosition:z.number().int().nullish()
});
type Item=z.infer<typeof page>["items"][number];
export const sensitive=/https?:\/\/\S+|[\w.+-]+@[\w.-]+\.[a-z]+|(?:bearer\s+|(?:password|secret|token|key|code)\s*[:=]\s*)\S+|[\w-]{32,}/gi;
function clean(value:string){
  return redact(value.replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g,"[code]")
    .replace(/https:\/\/(?:estio\.co|substo\.com)(\/(?:admin|studio)(?:\/[a-z][a-z-]*)*)(?:[?#]\S*)?(?=\s|$)/gi,"$1")
    .replace(sensitive,"[private]")).replace(/\s+/g," ").trim();
}

const bytes=(value:unknown)=>Buffer.byteLength(JSON.stringify(value));
const sectionSize=32000;
// Split only after joining and redacting. A redacted message can span several
// model calls. Neither half alone counts as the full message.
function* parts(m:Message):Generator<Message>{
  if(bytes(m)<sectionSize){yield m;return;}
  let part=0;
  let text="";
  for(const char of m.text){
    text+=char;
    // At most six bytes per UTF-16 code unit. Iterate by code point.
    if(text.length>=5200){
      yield {...m,text,part:++part};
      text="";
    }
  }
  if(text) yield {...m,text,part:++part};
}
function anchor(m:Message,budget:number):Message{
  if(bytes(m)<budget) return m;
  let n=Math.floor(budget/2);
  while(n>0){
    const sample={...m,text:m.text.slice(0,n)+" … "+m.text.slice(-n)};
    if(bytes(sample)<budget) return sample;
    n=Math.floor(n*0.8);
  }
  throw Error("Insufficient context budget");
}

// Keep one bounded window, the requested window and brief source anchors.
// Positions, roles and dates suffice for all other messages. No raw text or
// content hashes of individual messages are stored in the knowledge record.
export async function readSection(projectId:string,id:string,environment:string,updated:string,read:Read,
  signal:AbortSignal,previous?:ThreadKnowledge,analysisRuns?:number){
  const before=previous?.coverage;
  if(previous && (previous.updated!==updated || !before || before.section>=before.sections))
    throw Error("Invalid continuation");
  let runs=0,latestRun:unknown;
  async function get(args:Record<string,unknown>){
    signal.throwIfAborted();
    const p=page.parse(await read("t3_thread_read",{threadId:id,view:"messages",limit:100,runLimit:1,maxCharsPerItem:20000,...args}));
    signal.throwIfAborted();
    const t=p.thread,link=externalRoot(t,id);
    if(t.projectId!==projectId || link?.threadId!==id || link.environment!==environment || t.updatedAt!==updated ||
        (analysisRuns!==undefined && t.runCount!==analysisRuns) ||
        (runs && (runs!==t.runCount || latestRun!==t.latestRunId))) throw Error("Source changed");
    runs=t.runCount;
    latestRun=t.latestRunId;
    return p;
  }
  async function fullText(item:Item){
    let text=item.text!,fragment=item;
    while(fragment.textTruncated){
      if(!item.itemId || fragment.nextTextOffset!==text.length || text.length>500000) throw Error("Incomplete fragment");
      const {items}=await get({itemId:item.itemId,textOffset:text.length,limit:1});
      const next=items[0];
      if(items.length!==1 || !next.text || (["itemId","position","sourceThreadId","visibility","subagentId","senderThreadId",
        "status","type","createdBy","creationSource","updatedAt"] as const).some(key=>next[key]!==item[key]))
        throw Error("Source changed");
      text+=next.text;
      fragment=next;
    }
    return text;
  }

  const fingerprint=createHash("sha256").update(JSON.stringify(["sections-v1",projectId,id,environment,updated]));
  const roles={owner:0,assistant:0,agent:0,system:0};
  const source=new Map<number,{first:number;last:number;date?:string}>();
  const releases=new Set<number>(), commits=new Set<string>();
  const priorPositions=new Set([...(previous?.open??[]),...(previous?.decisions??[])].map(row=>row.position));
  for(const p of before?.unmatched??[]) priorPositions.add(p);
  const context:Message[]=[];
  let cursor=-1,ownerCount=0,limited=false,section=1,size=0,total=0;
  let first:Message|undefined,latestOwner:Message|undefined,latestAssistant:Message|undefined;
  let small:Message[]=[],current:Message[]=[],selected:Message[]=[];
  function append(m:Message,date?:string){
    const position=m.position;
    total+=bytes(m)+1;
    if(total<=47000) small.push(m);
    else small=[];
    if(m.role==="launch" || m.role==="owner") first??=m;
    if(m.role==="owner"){ownerCount++;latestOwner=m;}
    if(m.role==="assistant") latestAssistant=m;
    if(priorPositions.has(position)) context.push(anchor(m,700));
    for(const row of parts(m)){
      const length=bytes(row)+1;
      if(size+length>sectionSize){section++;size=0;current=[];}
      size+=length;
      current.push(row);
      if(section===before?.section) selected=current;
      const meta=source.get(position);
      if(meta) meta.last=section;
      else source.set(position,{first:section,last:section,date});
    }
  }
  for(;;){
    const p=await get({afterPosition:cursor});
    for(const i of p.items){
      if(i.position<=cursor) throw Error("Invalid order");
      cursor=i.position;
      if(i.visibility!=="local" || i.sourceThreadId!==id || i.subagentId || !["user_message","assistant_message"].includes(i.type)) continue;
      const launch=i.position===0 && launchId.safeParse(id).success && i.type==="user_message" &&
        i.createdBy==="agent" && i.creationSource==="mcp";
      const owner=i.type==="user_message" && i.createdBy==="user" && !i.senderThreadId && ["mobile","web"].includes(i.creationSource??"");
      const assistant=i.type==="assistant_message" && i.createdBy==="agent" && !i.senderThreadId;
      const role=owner?"owner":assistant?"assistant":i.createdBy==="agent"?"agent":"system";
      roles[role]++;
      fingerprint.update(JSON.stringify([i.position,i.itemId,i.updatedAt,role,i.status,i.senderThreadId]));
      const eligible=owner || launch || assistant;
      if(!i.text || i.status!=="completed"){if(eligible) limited=true; continue;}
      // Incoming agent notices can suggest a release for independent server
      // verification. No incoming notice text goes to the model.
      const raw=eligible?await fullText(i):i.text;
      fingerprint.update(JSON.stringify(raw));
      if(role==="assistant" || (role==="agent" && !launch)){
        const notice=raw.replace(/(?:\x60\x60\x60|~~~)[\s\S]*?(?:\x60\x60\x60|~~~|$)/g,"[code]");
        for(const line of notice.split("\n")){
          if(sensitiveLine(line) || !/\b(?:published|deployed|accepted|released|commit(?:ted)?)\b/i.test(line)) continue;
          if(/\b(?:published|deployed|accepted|released)\b/i.test(line)) releases.add(cursor);
          for(const [,sha] of line.matchAll(/\b(?:published|deployed|accepted|released|commit(?:ted)?)(?:\s+(?:revision|commit|build|release|as|at))?[\s:\x60*]+([\da-f]{9,12}|[\da-f]{40})\b/gi)){
            if(/[a-f]/i.test(sha)) commits.add(sha.toLowerCase());
          }
        }
      }
      if(!eligible) continue;
      const text=clean(raw);
      if(!text){limited=true;continue;}
      const date=z.string().datetime({offset:true}).safeParse(i.updatedAt);
      append({position:i.position,role:launch?"launch":owner?"owner":"assistant",text},
        date.success && Date.parse(date.data)<=Date.parse(updated)?date.data:undefined);
    }
    if(p.hasMore===false) break;
    if(!p.hasMore || !p.items.length || p.nextPosition!==cursor) throw Error("Incomplete history");
  }
  if(!first || (launchId.safeParse(id).success && first.role!=="launch")) throw Error("No owner evidence");

  // Start with the latest section so a single automatic pass can report the
  // final response. Explicit continuations fill earlier sections in order.
  const hash=fingerprint.update(JSON.stringify([runs,latestRun])).digest("hex");
  const sections=small.length?1:section;
  if(before && (before.fingerprint!==hash || before.sections!==sections || previous?.runs!==runs))
    throw Error("Source changed");
  const step=(before?.section??0)+1;
  const messages=small.length?small:before?selected:current;
  const anchors=new Set<number>();
  const fragments=new Set<number>();
  if(!small.length){
    for(const m of [first,latestOwner,latestAssistant]){
      if(!m || messages.some(row=>row.position===m.position)) continue;
      const sample=anchor(m,3800);
      messages.push(sample);
      if(m===sample) anchors.add(m.position);
      else fragments.add(m.position);
    }
    let remaining=4000;
    for(const m of context){
      if(messages.some(row=>row.position===m.position) || bytes(m)+1>remaining) continue;
      remaining-=bytes(m)+1;
      messages.push(m);
    }
    messages.sort((a,b)=>a.position-b.position);
  }
  let included=0,shortened=0;
  for(const [position,m] of source){
    if(step===sections || anchors.has(position) || m.last<step || m.first===sections) included++;
    else if(m.first<step || m.last===sections || fragments.has(position)) shortened++;
  }
  const count=roles.owner+roles.assistant+roles.agent+roles.system;
  return {runs,source,ownerCount,messages,launch:first.role==="launch",verify:()=>get({afterPosition:-1,limit:1}),
    coverage:{...roles,source:count,excluded:count-source.size,included,shortened,section:step,sections,fingerprint:hash,
      commits:[...commits].slice(-32),releases:[...releases].slice(-32),
      limited:limited || !!before?.limited || commits.size>32 || releases.size>32}};
}
