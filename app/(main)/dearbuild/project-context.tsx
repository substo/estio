"use client";
import {useEffect,useRef,useState} from "react";
import {contextAction,contextKeyPrefix,contextUrl,contextView} from "@/lib/build/context-api";
import {useBuildRequests} from "./access-boundary";

function hex(bytes:Uint8Array){
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}

export function ProjectContext(){
  const {denyAccess,isDenied}=useBuildRequests();
  const [view,setView]=useState<ReturnType<typeof contextView.parse>>();
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const current=useRef<AbortController|null>(null);
  useEffect(()=>()=>{current.current?.abort();current.current=null;},[]);

  async function send(kind:"status"|"enable"|"revoke"){
    if(current.current || isDenied()) return;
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
      const command=kind==="status"?{kind}:{kind,revision:view?.revision,...(digest?{digest}:{})};
      sent=true;
      const result=await fetch("/api/build/owner-chat",{method:"POST",mode:"same-origin",redirect:"error",cache:"no-store",
        signal:AbortSignal.any([c.signal,AbortSignal.timeout(12000)]),headers:{"Content-Type":"application/json"},
        body:JSON.stringify(contextAction.parse({action:"project-context",command}))});
      if(result.status===401 || result.status===403){denyAccess();return;}
      if(!result.ok) throw Error();
      const state=contextView.parse(await result.json());
      if(c.signal.aborted || isDenied()) return;
      setView(state);
      if(kind==="enable") setMessage("Key copied. Paste it into the secure T3 secret field only. Clear your clipboard after setup.");
      if(kind==="revoke") setMessage("Key revoked. New requests are blocked.");
    }catch{
      if(!c.signal.aborted && !isDenied()){
        if(sent) setView(undefined);
        setMessage(sent?"Status unknown. Refresh before using a key.":"Could not copy the key. Access has not changed.");
      }
    }finally{
      if(current.current===c){current.current=null;setBusy(false);}
    }
  }

  return <details className="min-w-0 text-sm" onToggle={e=>{if(e.currentTarget.open) void send("status");}}>
    <summary className="cursor-pointer underline">Context for new T3 chats</summary>
    <div className="my-2 max-w-lg space-y-2 rounded-xl border border-form-line p-3">
      <p>Let agents in the Estio T3 project look up private outcomes, approved guidance and related work for both editions. This cannot start jobs or change records.</p>
      <p>Connect once in T3. Use a project-only MCP server named <strong>dearbuild</strong> with the following address.</p>
      <code className="block break-all">{contextUrl}</code>
      <p>Use a protected Bearer key for Authorization. Anyone with the key can read this context for 30 days. Never paste it into chat.</p>
      {view && <p>{view.expires?"Key expires "+new Date(view.expires).toLocaleString():"No active key"}</p>}
      <div className="flex flex-wrap gap-2">
        {view && <button className="rounded-full bg-form-soft px-3 py-2 font-medium" disabled={busy}
          onClick={()=>void send(view.expires?"revoke":"enable")}>{view.expires?"Revoke key":"Enable and copy key"}</button>}
        <button className="underline" disabled={busy} onClick={()=>void send("status")}>Refresh key status</button>
      </div>
      <p role="status">{busy?"Checking access…":message}</p>
    </div>
  </details>;
}
