"use client";
import {useEffect,useRef,useState} from "react";
import {z} from "zod";
import {contextAction,contextKeyPrefix,contextUrl,contextView,contextTopic,contextPreview} from "@/lib/build/context-api";
import {projectedGuidance} from "@/lib/build/owner-chat-api";
import {importCheckText,importUnavailable} from "@/lib/build/isolated-import";
import {LibrarySample} from "./library-sample";
import { releaseGuidance, releasePreferences } from "@/lib/build/release-preferences";
import {studioNavigationGuidance,studioNavigationPreference} from "@/lib/build/studio-preferences";
import {useBuildRequests} from "./access-boundary";
import {incompleteSummary,needsAnalysis} from "@/lib/build/thread-recall";

function hex(bytes:Uint8Array){
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}

type Preview=ReturnType<typeof contextPreview.parse>["preview"];
const source=z.object({title:z.string(),position:z.number(),partial:z.boolean()});
const excerpt=z.object({position:z.number(),text:z.string(),reason:z.string().nullable().optional(),related:z.boolean().optional()});
const lineSchema=z.union([
  z.object({check:z.literal("Isolated import check"),app:z.enum(["estio","substo"]),commit:z.string().regex(/^[a-f0-9]{12}$/),
    source:z.string(),result:z.string(),limit:z.string()}).strict(),
  z.object({area:z.string(),feature:z.string(),featurePage:z.string().optional(),topic:z.string(),status:z.string(),paragraphs:z.array(z.string()),sources:z.array(source)}),
  source.extend(excerpt.shape),
  source.omit({position:true}).extend({entries:z.array(excerpt)}),
  z.object({feature:z.string(),what:z.string(),commit:z.string()}),
  z.object({scopes:z.array(z.object({app:z.string(),accepted:z.array(z.object({text:z.string()}))}))}),
]);

// Show only whole entries from the actual response. Keep warnings, paths
// and full citations in the unmodified text below the readable summary.
function readableLine(line:string):{label:string;paragraphs:string[];sources:string[];page?:string}[]{
  if(line===releaseGuidance) return [{label:"Project guidance · Releases",paragraphs:releasePreferences,sources:[]}];
  if(line===studioNavigationGuidance) return [{label:"Project guidance · Studio navigation",paragraphs:[studioNavigationPreference],sources:[]}];
  if(!line.startsWith("{")) return [];
  try{
    const item=lineSchema.parse(JSON.parse(line));
    const cite=(c:z.infer<typeof source>)=>c.title+" · Message #"+c.position+(c.partial?" · Partial":"");
    if("scopes" in item) return item.scopes.flatMap(scope=>scope.accepted.map(rule=>({
      label:"Approved guidance · "+scope.app,paragraphs:[rule.text],sources:[] as string[],
    })));
    if("check" in item) return [{label:item.check+" · "+item.commit,paragraphs:[item.result,item.limit],sources:[item.source]}];
    if("commit" in item) return [{label:item.feature+" · Published edit",paragraphs:[item.what],sources:[item.commit.slice(0,9)]}];
    if("entries" in item || "text" in item) return ("entries" in item?item.entries:[item]).map(entry=>({
      label:entry.related?"Same thread":"Earlier excerpt",
      paragraphs:entry.reason?[entry.text,entry.reason]:[entry.text],sources:[cite({...item,position:entry.position})]}));
    return [{label:item.area+" → "+item.feature+" · "+item.topic+" · "+item.status,page:item.featurePage,
      paragraphs:item.paragraphs,sources:item.sources.map(cite)}];
  }catch{return [];}
}

function PreviewResult({preview}:{preview:Preview}){
  const lines=preview.text.split("\n");
  const entries=lines.flatMap(readableLine);
  const warning=lines.find(line=>line===incompleteSummary || line===needsAnalysis);
  const marker=lines.indexOf("<dearbuild-evidence>");
  const guidance=marker>=0 && lines[marker+2]==="</dearbuild-evidence>"
    ? projectedGuidance(lines[marker+1],preview.app,"estio-pilot") : undefined;
  const sample=guidance?.name===preview.subject ? guidance?.check : undefined;
  const missing=lines.includes(importCheckText(undefined,preview.app).trimEnd());
  return <section aria-label="Context preview" className="space-y-2 break-words">
    <strong>{preview.app==="estio"?"Estio":"Substo"} · {preview.topic}</strong>
    <p>{preview.subject?"Product match · "+preview.subject:entries.some(item=>item.page)
      ?"Linked by page. No owner-confirmed product match.":"No confirmed product match."}</p>
    {!preview.hasHistory && <p>No matching history for this edition. A report can mention both editions and still be private to one.</p>}
    {preview.hasHistory && <p>{warning || "Reported history can be incomplete. Check the full response for warnings and guidance."}</p>}
    {sample ? <LibrarySample check={sample}/> : missing && <p role="status">{importUnavailable}</p>}
    {entries.map((item,i)=><div key={i} className="space-y-1 border-t border-form-line pt-2">
      <strong>{item.label}</strong>
      {item.page && <p className="text-xs">Page in this build · {item.page}</p>}
      {item.paragraphs.map((paragraph,j)=><p key={j}>{paragraph}</p>)}
      {item.sources.map((citation,j)=><p key={j} className="text-xs">{citation}</p>)}
    </div>)}
    <details>
      <summary className="cursor-pointer py-2">Full response for T3</summary>
      <pre className="whitespace-pre-wrap break-all text-xs">{preview.text}</pre>
    </details>
  </section>;
}

export function ProjectContext({savedOnly=false}:{savedOnly?:boolean}){
  const {denyAccess,isDenied}=useBuildRequests();
  const [view,setView]=useState<ReturnType<typeof contextView.parse>>();
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [app,setApp]=useState<"estio"|"substo">("estio");
  const [topic,setTopic]=useState("");
  const [preview,setPreview]=useState<Preview>();
  const panel=useRef<HTMLDetailsElement>(null);
  const current=useRef<AbortController|null>(null);
  useEffect(()=>()=>{current.current?.abort();current.current=null;},[]);

  useEffect(()=>{
    if(!preview || !view?.expires) return;
    const timeout=setTimeout(()=>{setPreview(undefined);setMessage("Preview expired. Check again for current results.");},Math.min(300000,Math.max(0,Date.parse(view.expires)-Date.now())));
    return ()=>clearTimeout(timeout);
  },[preview,view?.expires]);

  async function send(kind:"preview"|"status"|"enable"|"revoke"|"pair-mac"){
    if(current.current || isDenied() || (savedOnly && (kind==="enable" || kind==="pair-mac"))) return;
    setPreview(undefined);
    const input={app,topic:topic.trim()};
    if(kind==="preview" && !contextTopic.safeParse(input).success){
      setMessage("Enter a short topic without links, personal information or credentials.");
      return;
    }
    const c=new AbortController();
    current.current=c;
    setBusy(true);
    setMessage("");
    let sent=false;
    try{
      // The clear credential never enters the DOM, React state, URL or the
      // owner request. A failed clipboard write cannot issue a grant.
      let digest:string|undefined;
      if(kind==="enable"){
        const key=contextKeyPrefix+hex(crypto.getRandomValues(new Uint8Array(32)));
        await navigator.clipboard.writeText(key);
        digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key))));
      }
      if(c.signal.aborted || isDenied()) return;
      const command=kind==="status"?{kind}:{kind,revision:view?.revision,...(digest?{digest}:{}),...(kind==="preview"?{input}:{})};
      sent=true;
      const result=await fetch("/api/build/owner-chat",{method:"POST",mode:"same-origin",redirect:"error",cache:"no-store",
        signal:AbortSignal.any([c.signal,AbortSignal.timeout(12000)]),headers:{"Content-Type":"application/json"},
        body:JSON.stringify(contextAction.parse({action:"project-context",command}))});
      if(result.status===401 || result.status===403){denyAccess();return;}
      if(result.status===409){
        setView(undefined);
        setMessage("The connection changed. Refresh the status and check the linked Mac before connecting.");
        return;
      }
      if(!result.ok) throw Error();
      const body=await result.json();
      if(c.signal.aborted || isDenied()) return;
      if(kind==="preview"){
        const reply=contextPreview.parse(body);
        if(reply.revision!==view?.revision || reply.preview.app!==app || reply.preview.topic!==input.topic ||
          Date.parse(reply.expires)<=Date.now()) throw Error();
        if(panel.current?.open){
          setPreview(reply.preview);
          setMessage("Preview ready for "+(app==="estio"?"Estio":"Substo")+".");
        }
        return;
      }
      const state=contextView.parse(body);
      setView(state);
      if(kind==="pair-mac") setMessage("Read access enabled. Check for a dearbuild_context lookup in a new Estio chat in T3.");
      if(kind==="enable") setMessage("Key copied. Paste it into the secure T3 secret field only. Clear your clipboard after setup.");
      if(kind==="revoke") setMessage(view?.mac==="paired"?"Mac access revoked. New requests are blocked.":"Key revoked. New requests are blocked.");
    }catch{
      if(!c.signal.aborted && !isDenied()){
        if(sent) setView(undefined);
        setMessage(sent?"Status unknown. Refresh before continuing.":"Could not copy the key. Access has not changed.");
      }
    }finally{
      if(current.current===c){current.current=null;setBusy(false);}
    }
  }

  return <details ref={panel} className="min-w-0 text-sm" onToggle={e=>{
    if(e.target!==e.currentTarget) return;
    if(e.currentTarget.open) void send("status");
    else {setPreview(undefined);setMessage("");}
  }}>
    <summary className="cursor-pointer underline">Context for new T3 chats</summary>
    <div className="my-2 max-w-lg space-y-2 rounded-xl border border-form-line p-3">
      <p>Let agents in the Estio T3 project look up private outcomes, approved guidance and related work for both editions. This cannot start jobs or change records.</p>
      {savedOnly && view && !view.expires && <p>No active access. Reconnect the Mac to set up access.</p>}
      {!savedOnly && view?.mac==="available" && <>
        <p>Give the Mac linked to this project read access for 30 days. You can revoke it here. Full access stays unchanged.</p>
        <button className="rounded-full bg-form-soft px-3 py-2 font-medium" disabled={busy}
          onClick={()=>void send("pair-mac")}>Connect this Mac</button>
      </>}
      {view?.expires && <p>{view.mac==="paired"?"Mac access expires ":"Key expires "}{new Date(view.expires).toLocaleString()}</p>}
      {view?.expires && <form className="space-y-2" onSubmit={e=>{e.preventDefault();void send("preview");}}>
        <p>Check what a new T3 chat can read. This preview uses no AI and cannot confirm that a chat used the information.</p>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Preview edition" className="rounded-lg bg-form-soft p-2" value={app} disabled={busy}
            onChange={e=>{setPreview(undefined);setMessage("");setApp(e.target.value==="substo"?"substo":"estio");}}>
            <option value="estio">Estio</option><option value="substo">Substo</option>
          </select>
          <input aria-label="Preview topic" placeholder="Feature or topic" maxLength={256} disabled={busy} value={topic}
            className="min-w-0 flex-1 rounded-lg bg-form-soft p-2" onChange={e=>{setPreview(undefined);setMessage("");setTopic(e.target.value);}}/>
          <button type="submit" className="rounded-full bg-form-soft px-3 py-2 font-medium" disabled={busy || topic.trim().length<3}>Preview context</button>
        </div>
        {preview && <PreviewResult preview={preview}/>}
      </form>}
      {!savedOnly && view && !view.expires && <details open={!view.mac}>
        <summary className="cursor-pointer py-2">Manual setup</summary>
        <p>Connect once in T3. Use a project-only MCP server named <strong>dearbuild</strong> with the following address.</p>
        <code className="block break-all">{contextUrl}</code>
        <p>Use a protected Bearer key for Authorization. Anyone with the key can read this context for 30 days. Never paste it into chat.</p>
        <p>No active key</p>
        <button className="rounded-full bg-form-soft px-3 py-2 font-medium" disabled={busy}
          onClick={()=>void send("enable")}>Enable and copy key</button>
      </details>}
      <div className="flex flex-wrap gap-2">
        {view?.expires && <button className="rounded-full bg-form-soft px-3 py-2 font-medium" disabled={busy}
          onClick={()=>void send("revoke")}>{view.mac==="paired"?"Revoke Mac access":"Revoke key"}</button>}
        <button className="underline" disabled={busy} onClick={()=>void send("status")}>Refresh key status</button>
      </div>
      <p role="status">{busy?"Checking access…":message}</p>
    </div>
  </details>;
}
