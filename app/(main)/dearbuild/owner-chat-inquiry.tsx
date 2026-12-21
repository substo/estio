"use client";

import { useState } from "react";
import { FormButton } from "@/components/form";
import { inquiryAnswers, validAnswers, type InquiryAnswers, type InquiryView } from "@/lib/build/chat-inquiry";

// The parent keys this form by the exact live question. A same-turn refresh
// keeps a draft. A replacement question cannot inherit the earlier answer.
export function OwnerInquiry({ inquiry, disabled, submit }: {
  inquiry: InquiryView; disabled:boolean; submit:(answers:InquiryAnswers)=>void;
}) {
  const [values,set]=useState<InquiryAnswers>(()=>inquiry.fields.map(()=>[]));
  if (inquiry.status!=="open") return <p className="text-sm" role="status">{inquiry.status==="queued"
    ? "Answer saved. Waiting for the Mac to collect it."
    : "The Mac collected your answer. If this remains here, check T3 before you answer again."}</p>;
  const parsed=inquiryAnswers.safeParse(values);
  const ready=!disabled && parsed.success && validAnswers(inquiry.fields,parsed.data);
  function update(i:number, value:InquiryAnswers[number]) {
    set(current=>current.map((old,j)=>j===i?value:old));
  }
  return <form className="space-y-3 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]"
    aria-label="Answer in DearBuild" onSubmit={event=>{
      event.preventDefault();
      if (ready && parsed.success) submit(parsed.data);
    }}>
    <p className="font-semibold">T3 needs your input</p>
    {inquiry.fields.map((field,i)=>{
      const value=values[i];
      const picked=typeof value==="string"?[]:value;
      return <fieldset key={i} className="min-w-0 space-y-2">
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
    <p className="text-form-muted">Your answer goes to this conversation. Keep credentials and customer data out. This cannot grant permissions.</p>
    <FormButton type="submit" variant="primary" size="sm" disabled={!ready}>Send answer to T3</FormButton>
  </form>;
}
