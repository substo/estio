"use client";
import {useContext,useState} from "react";
import {FormDialog} from "@/components/form";
import {WorkVisibility} from "./thread-product";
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
  const [open,show]=useState(false);
  const visible=useContext(WorkVisibility);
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
    <section className="min-w-0 border-t border-form-line pt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h3 className="text-base font-semibold">Publication</h3>
        <FormDialog open={open && visible} onOpenChange={show} title="Release history"
          description="Publication confirms the linked changes only. Check each release against the current version."
          trigger={<button type="button" className={control}>Release history · {caption}</button>}>
          <div className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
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
          </div>
        </FormDialog>
      </div>
      <p>{proof==="included"?"The current version includes all linked changes.":
        proof==="excluded"?"Check current release. At least one linked change is outside the current version.":
        count?"Published earlier. Check whether the current version includes these changes.":
        reported?"A message reports a release. No linked publication confirms it.":
        receipts.length?"No matching publication found.":"No release has been verified for this work."}</p>
      {!!suggestions.length && <button type="button" className={control} onClick={()=>show(true)}>
        Review {suggestions.length} possible {suggestions.length===1?"match":"matches"}
      </button>}
      {releases?.partial && <p className="text-form-muted">Earlier releases may be missing.</p>}
    </section>
    {links && (!!links.rules.length || !!links.missing) && <section className="min-w-0 space-y-2 border-t border-form-line pt-4 text-sm">
      <h3 className="text-base font-semibold">Approved decisions <span className="font-normal text-form-muted">· {links.rules.length} current{!!links.missing && " · "+links.missing+" unconfirmed"}</span></h3>
      {links.rules.map((rule,i)=><div key={rule.subjectId+i} className="space-y-1">
        <a className="font-medium text-form-accent hover:underline" href={productHash({kind:"subject",id:rule.subjectId})}
          aria-label={"Open "+rule.name+" in Product"}>{rule.name} · Revision {rule.revision} ↗</a>
        <p className="text-form-muted">{rule.text}</p>
      </div>)}
      {!!links.missing && <p>Some linked decisions are no longer confirmed. Check the current guidance in Product.</p>}
    </section>}
  </>;
}
