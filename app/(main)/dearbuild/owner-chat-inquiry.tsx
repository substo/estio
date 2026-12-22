"use client";

import { useEffect, useState } from "react";
import { FormButton } from "@/components/form";
import { inquiryAnswers, validAnswers, type InquiryAnswers, type InquiryView } from "@/lib/build/chat-inquiry";
import type { ChatTurn } from "./owner-chat-session";

type AnswerForm = {
  values: InquiryAnswers;
  update(index: number, value: InquiryAnswers[number]): void;
};

type Draft = { thread: string; turn: string; ref: string; fields: string; answers: InquiryAnswers };

// The Mac serves one active turn. Keep the answer in this mounted owner
// session only. Never copy a draft to a new turn or a replacement form.
export function useInquiryDraft(threads: Record<string,{turns:ChatTurn[]}|null>) {
  const [draft,setDraft]=useState<Draft>();
  const turn=draft && threads[draft.thread]?.turns.at(-1);
  const input=turn?.workflow?.inquiry ?? turn?.askInput?.inquiry;
  const current=draft && turn?.status==="sending" && turn.id===draft.turn &&
    input?.status==="open" && input.ref===draft.ref && JSON.stringify(input.fields)===draft.fields;
  useEffect(()=>{
    if (draft && !current) setDraft(saved=>saved===draft ? undefined : saved);
  },[draft,current]);
  return (thread:string,turnId:string,form:InquiryView): AnswerForm =>{
    const fields=JSON.stringify(form.fields);
    const values: InquiryAnswers=current && draft.thread===thread && draft.turn===turnId &&
      draft.ref===form.ref && draft.fields===fields ? draft.answers : form.fields.map(()=>[]);
    return {values,update(i:number,value:InquiryAnswers[number]) {
      setDraft({thread,turn:turnId,ref:form.ref,fields,answers:values.map((old,j)=>j===i?value:old)});
    }};
  };
}

export function OwnerInquiry({ inquiry, disabled, submit, draft }: {
  inquiry: InquiryView; disabled:boolean; submit:(answers:InquiryAnswers)=>void;
  draft: AnswerForm;
}) {
  const {values,update}=draft;
  if (inquiry.status!=="open") return <p className="text-sm" role="status">{inquiry.status==="queued"
    ? "Answer saved. Waiting for the Mac to collect it."
    : "The Mac collected your answer. If this remains here, check T3 before you answer again."}</p>;
  const parsed=inquiryAnswers.safeParse(values);
  const ready=!disabled && parsed.success && validAnswers(inquiry.fields,parsed.data);
  return <form className="space-y-3 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]"
    aria-label="Answer in DearBuild" onSubmit={event=>{
      event.preventDefault();
      if (ready && parsed.success) submit(parsed.data);
    }}>
    <p className="font-semibold">T3 needs your input</p>
    {inquiry.fields.map((field,i)=>{
      const value=values[i];
      const picked=typeof value==="string"?[]:value;
      return <fieldset key={i} disabled={disabled} className="min-w-0 space-y-2">
        <legend className="w-full font-medium whitespace-pre-wrap">{field.question}</legend>
        {field.multiple && <p className="text-form-muted">Select one or more options.</p>}
        {field.options.map((option,j)=><label key={j} className="flex items-start gap-2 rounded-lg py-1.5">
          <input type={field.multiple?"checkbox":"radio"} name={"question-"+i} className="mt-1 shrink-0"
            checked={picked.includes(j)} onChange={event=>update(i,!field.multiple?[j]:
              event.target.checked?[...picked,j]:picked.filter(index=>index!==j))}/>
          <span className="min-w-0">{option.label}
            {option.description && <span className="block text-form-muted">{option.description}</span>}
          </span>
        </label>)}
        {field.custom && <label className="block">{field.options.length?"Or write your answer":"Your answer"}
          <textarea maxLength={1000} className="fm-field mt-1 min-h-20 w-full" autoComplete="off"
            value={typeof value==="string"?value:""} onChange={event=>update(i,event.target.value)}/>
        </label>}
      </fieldset>;
    })}
    <p className="text-form-muted">Your answer goes to the agent that asked. Keep credentials and customer data out. This cannot grant permissions.</p>
    <FormButton type="submit" variant="primary" size="sm" disabled={!ready}>Send answer to T3</FormButton>
  </form>;
}
