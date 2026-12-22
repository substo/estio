"use client";

import {useState} from "react";
import {FormButton} from "@/components/form";
import type {Command} from "@/lib/build/chat-task";
import {scopeMessage} from "@/lib/build/owner-chat-api";
import type {ChatTurn} from "./owner-chat-session";
import {scopeName} from "./memory-citation";

export function OwnerScopeReview({turn,request,disabled,submit}:{
  turn: ChatTurn; request: Command; disabled:boolean;
  submit:(command:Command, question:string)=>void;
}) {
  const [checked,confirm]=useState(false);
  const [answer,setAnswer]=useState("");
  const {scopeReview:review,guidance:source,workflow}=turn;
  if (!review || !source || !workflow || request.stage!=="plan" || !request.reviseFrom) return null;
  const question=workflow.result?.question;
  const ready=!disabled && checked && (!question || !!answer.trim());
  const edition=scopeName[source.app];
  return <details onToggle={event=>{if (!event.currentTarget.open) confirm(false);}}
    className="space-y-3 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
    <summary className="cursor-pointer font-semibold">Review both sets of rules</summary>
    <p>{source.name} · {edition} · Product revision {source.revision}</p>
    <p>If any rules conflict, leave this task on hold. Neither set has priority.</p>
    {source.rules.map((rule,i)=><div key={i} className="space-y-1 rounded-lg bg-form-surface p-3">
      <strong>{scopeName[rule.app]} · {rule.kind==="goal"?"Goal":"Decision"} · revision {rule.decision.revision}</strong>
      <p className="whitespace-pre-wrap">{rule.text}</p>
      <p className="whitespace-pre-wrap">Reason · {review.reasons[i]}</p>
    </div>)}
    {question && <label className="fm-label">{question}
      <textarea className="fm-field mt-1 min-h-24 w-full" maxLength={8000-scopeMessage.length-1}
        value={answer} disabled={disabled} onChange={event=>{setAnswer(event.target.value);confirm(false);}} />
    </label>}
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={checked} disabled={disabled} onChange={e=>confirm(e.target.checked)} />
      I checked all {review.reasons.length} rules. They can apply together to this task.
    </label>
    <p>Review the new plan and models before edits. Automatic push stays off. The saved rules stay unchanged.</p>
    <FormButton variant="primary" size="sm" disabled={!ready} onClick={()=>{
      if (!ready) return;
      confirm(false);
      submit({...request,scopeReview:review.version},scopeMessage+(question?"\n"+answer:""));
    }}>Replan with both sets</FormButton>
  </details>;
}
