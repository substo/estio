import {z} from "zod";
import {externalRoot} from "../../lib/build/thread-identity";
import {archivePage,type ArchiveTicket,type ArchivePage} from "../../lib/build/thread-pages";
import {sensitive} from "../../lib/build/briefing-safety";

export function redact(text:string){
  return text.replace(/(?:```|~~~)[\s\S]*?(?:```|~~~|$)/g,"[code]")
    .replace(/-----BEGIN [^-]+-----[\s\S]*?(?:-----END [^-]+-----|$)/g,"[private]")
    .replace(/(?:[\w+.-]+:\/\/|www\.|\/(?:Users|home|private)\/)\S+|[\w.+-]+@[\w.-]+\.[a-z]+|[\w-]{32,}/gi,"[private]")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]|\p{Cf}/gu," ")
    .split("\n").map(line=>sensitive(line)||/\b(?:pin|code|passphrase|key)\s*[:=]/i.test(line)?"[private]":line).join("\n");
}
type Read=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
const item=z.object({itemId:z.string(),sourceThreadId:z.string(),position:z.number().int().nonnegative(),
  visibility:z.string(),type:z.string(),createdBy:z.string().nullish(),creationSource:z.string().nullish(),
  senderThreadId:z.string().nullish(),subagentId:z.string().nullish(),text:z.string().nullish(),
  textTruncated:z.boolean(),nextTextOffset:z.number().int().nullish(),status:z.string(),updatedAt:z.string().nullish()});
const source=z.object({thread:z.object({projectId:z.string(),updatedAt:z.string(),runCount:z.number(),
  archived:z.literal(false)}).passthrough(),items:z.array(item).max(50),hasMore:z.boolean().optional(),nextPosition:z.number().nullish()});

// Explicit private import only. Never pass these pages to a model or recall.
export async function readThreadPage(project:string,id:string,ticket:ArchiveTicket,read:Read):Promise<ArchivePage>{
  const deadline=Date.now()+35000;
  async function get(args:Record<string,unknown>){
    if(Date.now()>deadline) throw Error("History timed out");
    const page=source.parse(await read("t3_thread_read",{threadId:id,view:"messages",limit:50,runLimit:1,maxCharsPerItem:20000,...args}));
    const t=page.thread;
    if(t.projectId!==project || externalRoot(t,id)?.environment!==ticket.environment ||
      t.runCount!==ticket.runs || t.updatedAt!==ticket.updated) throw Error("History changed");
    return page;
  }
  const p=await get({afterPosition:ticket.cursor});
  let cursor=ticket.cursor,omitted=0,bytes=0;
  const messages:ArchivePage["messages"]=[];
  if(p.hasMore==null || (p.hasMore && (!p.items.length || p.nextPosition!==p.items.at(-1)?.position))) throw Error("Missing cursor");
  for(const m of p.items){
    if(m.position<=cursor) throw Error("Invalid order");
    if(m.visibility!=="local" || m.sourceThreadId!==id || m.subagentId || m.status!=="completed" ||
        !["assistant_message","user_message"].includes(m.type) || !m.text){
      omitted++;cursor=m.position;continue;
    }
    let full=m.text,part=m;
    while(part.textTruncated){
      const offset=part.nextTextOffset;
      if(offset!==full.length || offset>500000) throw Error("Incomplete message");
      const [next]=(await get({itemId:m.itemId,textOffset:offset,limit:1})).items;
      if(!next?.text || next.itemId!==m.itemId || next.position!==m.position || next.sourceThreadId!==id ||
        next.visibility!=="local" || next.subagentId || next.senderThreadId!==m.senderThreadId ||
        next.status!==m.status || next.type!==m.type || next.createdBy!==m.createdBy || next.creationSource!==m.creationSource)
        throw Error("Message changed");
      part=next;full+=next.text;
    }
    const role=m.type==="assistant_message"?"assistant":m.createdBy==="user" && !m.senderThreadId &&
      ["web","mobile"].includes(m.creationSource??"")?"owner":m.createdBy==="agent"?"agent":"system";
    const text=redact(full);
    const entry={position:m.position,role,text,at:m.updatedAt??null} as const;
    const size=Buffer.byteLength(JSON.stringify(entry));
    if(size>115000) throw Error("Message too large");
    if(bytes+size>145000) return archivePage.parse({messages,omitted,next:cursor});
    bytes+=size;messages.push(entry);cursor=m.position;
  }
  return archivePage.parse({messages,omitted,next:p.hasMore?cursor:null});
}
