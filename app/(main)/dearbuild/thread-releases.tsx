"use client";
import {useState} from "react";
import type {z} from "zod";
import type {TrackedThread} from "@/lib/build/tracked-threads";
import type {threadDetail} from "@/lib/build/thread-pages";
import {productHash} from "@/lib/build/product-links";

type Detail=z.infer<typeof threadDetail>;
type Receipt=NonNullable<Detail["releases"]>["linked"][number];
export type ReleaseProof="included"|"unknown"|"excluded"|"none";
const linked=(data:Detail)=>data.releases?.linked??(data.links?[data.links]:[]);

export function releaseProof(data?:Detail):ReleaseProof {
  if(!data) return "unknown";
  const receipts=linked(data);
  if(!receipts.length) return "none";
  if(receipts.some(r=>r.publication?.included==="no")) return "excluded";
  if(receipts.some(r=>r.publication?.included!=="yes")) return "unknown";
  return "included";
}

function byPublication(receipts:Receipt[]){
  // Two edits may have shipped together. Count the publication once, but
  // keep every linked commit and check current inclusion independently.
  const groups=new Map<string,Receipt[]>();
  for(const entry of receipts){
    const p=entry.publication;
    const key=p?p.revision+"/"+p.at:entry.commit;
    const rows=groups.get(key)??[];
    rows.push(entry);
    groups.set(key,rows);
  }
  return [...groups.values()].sort(([a],[b])=>(b.publication?.at??"").localeCompare(a.publication?.at??""));
}

const inclusion={yes:"In current release",no:"Outside current release",unknown:"Current inclusion unknown"};
const control="min-h-10 font-medium text-form-accent underline disabled:opacity-50";
export function ThreadReleases({data,item,disabled,link,refresh}:{data:Detail;item:TrackedThread;disabled:boolean;
  link:(commit:string)=>Promise<boolean>;refresh:()=>void}){
  const [commit,choose]=useState("");
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState("");
  const {links,releases}=data;
  const receipts=linked(data);
  const publications=byPublication(receipts);
  const count=publications.filter(([r])=>r.publication).length;
  const report=item.progress??item.knowledge;
  const reported=!!report?.coverage?.releases.length || report?.outcomes?.some(o=>o.status==="deployed");
  const suggestions=releases?.suggestions??[];
  const valid=/^[a-f0-9]{40}$/.test(commit);
  const blocked=disabled || saving || !!item.requested;
  const caption=count ? count+(count===1?" linked release":" linked releases") :
    receipts.length || reported ? "Publication unconfirmed":"No releases linked";
  const proof=releaseProof(data);
  async function associate(){
    if(!valid || blocked) return;
    setSaving(true);
    setNotice("");
    const ok=await link(commit);
    if(ok) choose("");
    setNotice(ok?"Release linked.":"Could not confirm the link. Refresh Work and check the commit before trying again.");
    setSaving(false);
  }
  return <>
    <details className="space-y-3 rounded-xl border border-form-line px-4 py-3">
      <summary className="cursor-pointer font-medium">Release history · {caption}
        {proof==="excluded"?" · Check current release":proof==="unknown" && count?" · Check inclusion":""}
        {!!suggestions.length && " · "+suggestions.length+" to review"}
      </summary>
      {reported && !count && <p>A message reports a release. No linked publication confirms it.</p>}
      {count>0 && <p>These records confirm publication of the linked commits. They do not verify every reported change.</p>}
      {publications.map(group=>{
        const p=group[0].publication;
        return <div key={group[0].commit} className="space-y-1 border-t border-form-line pt-2">
          <p className="font-medium">{p?"Published in "+p.revision.slice(0,9)+" · "+new Date(p.at).toLocaleString():"Publication unconfirmed"}</p>
          {group.map(({commit,publication})=><p key={commit} className="text-sm">Commit {commit.slice(0,9)} · {publication?inclusion[publication.included]:"No matching evidence"}</p>)}
        </div>;
      })}
      {releases?.partial && <p className="text-form-muted">The release record has gaps. Earlier releases may be missing.</p>}
      {!!releases?.unmatched && <p>Some commit references could not be matched to a single published change.</p>}
      {!!report?.coverage?.releases.length && <p className="text-sm text-form-muted">
        Release references in T3 messages {report.coverage.releases.map(n=>"#"+n).join(", ")}. A mention alone cannot confirm publication.
      </p>}
      {releases && <button className={control} disabled={disabled||saving} type="button" onClick={refresh}>Recheck release history</button>}
      {item.app==="project"? <p>File this thread under an edition before linking a release.</p> :
        <div className="space-y-2 border-t border-form-line pt-2">
          {!!suggestions.length && <>
            <p>These published commits match references in the conversation. Confirm which belong to this work.</p>
            {suggestions.map(({commit:id,publication})=><button type="button" className={control+" block text-left"} key={id}
              disabled={blocked} onClick={()=>{choose(id);setNotice("");}}>Review {id.slice(0,9)}
              {publication && " · "+new Date(publication.at).toLocaleDateString()+" · "+inclusion[publication.included]}</button>)}
          </>}
          <label className="block">Full commit ID
            <input className="mt-1 block w-full min-w-0 rounded-lg bg-form-surface p-2" value={commit} autoComplete="off" spellCheck={false}
              disabled={blocked} onChange={e=>{choose(e.target.value.trim().toLowerCase());setNotice("");}}/>
          </label>
          {commit && !valid && <p>Enter all 40 characters.</p>}
          {valid && <p className="break-all text-sm">Link {commit} to this work in {item.app==="estio"?"Estio":"Substo"}?</p>}
          <button type="button" className={control} disabled={blocked || !valid} onClick={associate}>{saving?"Checking release…":"Verify and link release"}</button>
          {notice && <p role="status">{notice}</p>}
        </div>}
    </details>
    {links && (!!links.rules.length || !!links.missing) && <details className="space-y-3 rounded-xl border border-form-line px-4 py-3">
      <summary className="cursor-pointer font-medium">Approved decisions · {links.rules.length} current{!!links.missing && " · "+links.missing+" unconfirmed"}</summary>
      {links.rules.map((rule,i)=><div key={rule.subjectId+i} className="space-y-1">
        <p className="font-medium">{rule.name} · Revision {rule.revision}</p>
        <p>{rule.text}</p>
        <a className="text-form-accent underline" href={productHash({kind:"subject",id:rule.subjectId})}>Open {rule.name} in Product</a>
      </div>)}
      {!!links.missing && <p>Some linked decisions are no longer confirmed. Check the current guidance in Product.</p>}
    </details>}
  </>;
}
