"use client";
import {useEffect,useState} from "react";
import {coverageHeader} from "@/lib/build/tracked-threads";
import {rootHeader} from "@/lib/build/thread-identity";
import {memoryResponse,recallSources,taskRecallHeader} from "@/lib/build/thread-recall";
import {importCheckHeader} from "@/lib/build/isolated-import";
import {useBuildRequests} from "./access-boundary";

type Options={
  app?:"estio"|"substo";
  enabled?:boolean;
  preview?:boolean;
  includeImport?:boolean;
  revision?:string;
};

// Work must use the same authorized read, projections and response checks
// as Product. Search terms, drafts and local revision keys stay in the tab.
export function useThreadMemory({app,enabled=true,preview,includeImport,revision}:Options) {
  const {denyAccess,isDenied}=useBuildRequests();
  const [attempt,setAttempt]=useState(0);
  const [result,setResult]=useState<{key:string;memory?:ReturnType<typeof memoryResponse.parse>}>();
  const key=JSON.stringify([app,preview,includeImport,revision,attempt]);
  useEffect(()=>{
    if(!enabled || !(includeImport || revision)) return;
    const refresh=()=>{
      setResult(undefined);
      if(document.visibilityState==="visible") setAttempt(n=>n+1);
    };
    document.addEventListener("visibilitychange",refresh);
    return ()=>document.removeEventListener("visibilitychange",refresh);
  },[enabled,includeImport,revision]);
  useEffect(()=>{
    setResult(undefined);
    if(!enabled || isDenied()) return;
    const controller=new AbortController();
    async function read() {
      const response=await fetch("/api/build/owner-chat",{
        method:"POST",mode:"same-origin",cache:"no-store",redirect:"error",
        headers:{[rootHeader]:"v1",[coverageHeader]:"v1","Content-Type":"application/json",[taskRecallHeader]:preview?"v2":"v3",...(includeImport?{[importCheckHeader]:"v2"}:{})},
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),
        body:JSON.stringify({action:"tracked",command:{kind:"recall",app}})
      });
      if(response.status===401 || response.status===403) return denyAccess();
      if(!response.ok) throw Error();
      const body=await response.json();
      const memory=Array.isArray(body)?{sources:recallSources.parse(body),tasks:[]}:memoryResponse.parse(body);
      if(!controller.signal.aborted && !isDenied()) setResult({key,memory});
    }
    void read().catch(()=>{if(!controller.signal.aborted && !isDenied()) setResult({key});});
    return ()=>controller.abort();
  },[app,denyAccess,isDenied,enabled,key,includeImport,preview]);
  const current=enabled && result?.key===key && !isDenied()?result:undefined;
  return {memory:current?.memory,error:!!current && !current.memory,retry:()=>setAttempt(n=>n+1)};
}
