"use client";

import {useId, useState} from "react";
import {FormButton} from "@/components/form";
import {selectionMessage,updateProductMessage} from "@/lib/build/owner-chat-api";
import type {LookupProduct, LookupEdition} from "./owner-lookup-read";
import {scopeName} from "./memory-citation";
import {useRevisionModels} from "./owner-revision-models";
import type {ChatSnapshot} from "@/lib/build/owner-chat-api";
import type {Command,Route,Workflow} from "@/lib/build/chat-task";

export function UpdatedTaskProduct({previous,product,app,disabled,question,submit,w,choices,profile}:{
  w:Workflow; choices:Route[]; profile:ChatSnapshot["preferences"];
  previous:{name:string;revision:number}; product:LookupProduct; app:LookupEdition; disabled:boolean;
  question?:string; submit:(command:Command,message:string)=>void;
}) {
  const [answer,setAnswer]=useState("");
  const {request,available,control}=useRevisionModels(w,choices,profile);
  if (!request) return null;
  const message=updateProductMessage(previous.revision,product.revision);
  const limit=7999-message.length;
  return <details className="space-y-3 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
    <summary className="cursor-pointer font-semibold">Review updated product</summary>
    <p>{scopeName[app]} · {product.primaryArea} · {product.kind}</p>
    <p>Previous · {previous.name} · revision {previous.revision}</p>
    <p>Current · {product.name} · revision {product.revision}</p>
    <p>Keep the original request in this chat. AI will check the current rules. You must approve the new plan before edits.</p>
    {question && <label className="fm-label block">{question}
      <textarea className="fm-field mt-1 min-h-20 w-full" value={answer} maxLength={limit}
        onChange={event=>setAnswer(event.target.value)} />
    </label>}
    {control}
    <FormButton variant="primary" size="sm" disabled={disabled || !available || !!question && (!answer.trim() || answer.length>limit)}
      onClick={()=>submit(request,message+(question?"\n"+answer.trim():""))}>
      Replan with revision {product.revision}
    </FormButton>
  </details>;
}

export function TaskProduct({products, app, disabled, question, answer, editAnswer, submit}:{
  products: LookupProduct[]; app: LookupEdition; disabled: boolean;
  question?: string; answer: string; editAnswer:(value:string)=>void;
  submit:(choice:LookupProduct, message:string)=>void;
}) {
  const group = useId();
  const [filter, search] = useState("");
  const [picked, pick] = useState<LookupProduct>();
  const terms = filter.toLowerCase().trim().split(/\s+/);
  const items = products.filter(p => (p.app === "both" || p.app === app) &&
    terms.every(term => [p.primaryArea, p.name, p.id, p.kind].join(" ").toLowerCase().includes(term)));
  const selected = picked && items.find(p => p.id === picked.id && p.revision === picked.revision &&
    p.name === picked.name && p.kind === picked.kind && p.app === picked.app && p.primaryArea === picked.primaryArea);
  const ready = !disabled && selected && (!question || answer.trim());
  return <details className="space-y-3 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]"
    onToggle={event=>{if (!event.currentTarget.open) pick(undefined);}}>
    <summary className="cursor-pointer font-semibold">Choose a product for this task</summary>
    <p>Link this task to one product in {scopeName[app]}. You can review the new plan before any edits.</p>
    <label className="fm-label block">Find a feature or process
      <input type="search" className="fm-field mt-1 w-full" value={filter}
        onChange={event=>{search(event.target.value); pick(undefined);}} placeholder="Name, area or ID" />
    </label>
    <fieldset className="min-w-0">
      <legend className="mb-1 font-medium" aria-live="polite">
        {items.length ? "Select one product (" + items.length + ")" : "No match. Try another name or area."}
      </legend>
      <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg">
        {items.map(p=><label key={p.id} className="flex cursor-pointer items-start gap-2 rounded-lg bg-form-surface p-3">
          <input type="radio" name={group} className="mt-1 shrink-0" checked={selected?.id===p.id}
            onChange={()=>pick(p)} />
          <span className="min-w-0">
            <strong>{p.name}</strong>
            <span className="block text-form-muted">{p.primaryArea} · {scopeName[p.app]} · {p.kind}</span>
            <span className="block text-xs text-form-muted">{p.id} · revision {p.revision}</span>
          </span>
        </label>)}
      </div>
    </fieldset>
    {selected && <p role="status">Selected · {selected.name} · {selected.id} · revision {selected.revision}</p>}
    {question && <label className="fm-label block">{question}
      <textarea className="fm-field mt-1 min-h-20 w-full" value={answer} maxLength={7999-selectionMessage.length}
        onChange={event=>editAnswer(event.target.value)} />
    </label>}
    <FormButton variant="primary" size="sm" disabled={!ready || !!question && answer.length > 7999-selectionMessage.length}
      onClick={()=>{if (ready && selected) submit(selected, selectionMessage + (question ? "\n" + answer.trim() : ""));}}>
      Replan with selected product
    </FormButton>
  </details>;
}
