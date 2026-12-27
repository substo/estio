"use client";

import {useEffect, useRef, useState} from "react";
import {FormButton, FormDialog} from "@/components/form";
import {readRuleResult, ruleDraft, type RuleRequest, type RuleResult} from "@/lib/build/pilot/rule-api";
import {BuildRequestError, useBuildRequests} from "./access-boundary";
import type {LookupProduct, LookupEdition} from "./owner-lookup-read";
import type {MemoryRow} from "./memory-page";
import {scopeName} from "./memory-citation";

type Review = Extract<RuleResult,{status:"review"}>;
type Receipt = Extract<RuleResult,{status:"recorded"}>;

export function ProductRuleEditor({product,app,previous,onRecorded,fromPlan}:{
  fromPlan?:boolean;
  product:LookupProduct; app:LookupEdition; previous?:MemoryRow; onRecorded:()=>void;
}) {
  const {pilotSetup,isDenied}=useBuildRequests();
  const [open,setOpen]=useState(false);
  const [kind,setKind]=useState<"decision"|"goal">(previous?.kind==="goal" ? "goal" : "decision");
  const [text,setText]=useState(previous?.text ?? "");
  const [reason,setReason]=useState(previous?.reason ?? "");
  const [review,setReview]=useState<Review>();
  const [receipt,setReceipt]=useState<Receipt>();
  const [notice,setNotice]=useState("");
  const [checking,setChecking]=useState(false);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const summary=useRef<HTMLHeadingElement>(null);
  const entry=useRef<HTMLTextAreaElement>(null);
  const noun=kind==="goal" ? "goal" : "decision";
  const changed=!previous || text!==previous.text || reason!==previous.reason;
  useEffect(()=>{
    if (open && !busy) (review ? summary : entry).current?.focus();
  },[open,busy,review]);
  async function send(input:RuleRequest) {
    if (isDenied() || lock.current) return;
    lock.current=true;
    setBusy(true);
    setNotice("");
    try {
      const result=readRuleResult(input,await pilotSetup(input));
      if (isDenied()) return;
      if (result.status==="review") setReview(result);
      else {
        setReceipt(result);
        setChecking(false);
      }
    } catch (error) {
      if (isDenied()) return;
      if (input.action==="review-rule" || (input.action==="approve-rule" && error instanceof BuildRequestError && error.status===409)) {
        setReview(undefined);
        setNotice(error instanceof BuildRequestError && error.status===409
          ? "Product or guidance changed. Check the latest history before reviewing again."
          : "Could not review this entry. No approval was sent.");
      } else {
        setChecking(true);
        setNotice("Approval is unconfirmed. Check the receipt or open Decisions and feedback before creating another entry.");
      }
    } finally {
      lock.current=false;
      setBusy(false);
    }
  }
  function preview() {
    const draft=ruleDraft.safeParse({requestId:crypto.randomUUID(),kind,text,reason,name:product.name,
      target:{kind:product.kind,subjectId:product.id,nodeRevision:product.revision,app},
      replaces:previous ? {recordId:previous.recordId,revision:previous.revision,text:previous.text,reason:previous.reason} : null});
    if (draft.success) void send({action:"review-rule",draft:draft.data});
    else setNotice("Check the text and reason. Each field must contain 1 to 4,000 characters.");
  }
  function toggle(value:boolean) {
    if (lock.current) return;
    setOpen(value);
    if (!value && receipt) {
      setText("");
      setReason("");
      setReceipt(undefined);
      setReview(undefined);
      onRecorded();
    } else if (!value && !checking) {
      setReview(undefined);
      setNotice("");
    }
  }
  return <FormDialog open={open} onOpenChange={toggle}
    title={previous ? "Correct "+noun : "Add a decision or goal"}
    description={product.name+" · "+scopeName[app]+" only · Product revision "+product.revision}
    trigger={<FormButton size="sm" variant="secondary">{checking ? "Check approval" : previous ? "Correct "+noun : "Add decision or goal"}</FormButton>}
    actions={receipt ? <FormButton onClick={()=>toggle(false)}>Done</FormButton> :
      review ? <>
        {!checking && <FormButton disabled={busy} onClick={()=>setReview(undefined)}>Edit</FormButton>}
        <FormButton variant="primary" disabled={busy || (!checking && review.impact.entry==="history-limit")} onClick={()=>void send({
          action:checking?"check-rule":"approve-rule",draft:review.draft,version:review.version
        })}>{checking ? "Check receipt" : previous ? "Approve correction" : "Approve "+noun}</FormButton>
      </> : <FormButton variant="primary" disabled={busy || !text.trim() || !reason.trim() || !changed}
        onClick={preview}>Review {noun}</FormButton>}>
    <div className="space-y-3 text-sm [overflow-wrap:anywhere]" aria-busy={busy}>
      {fromPlan && !receipt && <p>This rule applies to future tasks for this product and edition. After approval, update the plan before starting edits.</p>}
      {review ? <>
        <h3 ref={summary} tabIndex={-1} className="font-semibold">{receipt
          ? receipt.current ? "Approved · revision "+receipt.revision : "Recorded earlier · A newer revision is active"
          : checking ? "Check approval" : "Review "+noun}</h3>
        {previous && !receipt && <div className="rounded-lg bg-form-soft p-3 whitespace-pre-wrap">
          <strong>Replaces revision {previous.revision}</strong>
          <p>{previous.text}</p><p>{previous.reason}</p>
        </div>}
        <div className="space-y-1 whitespace-pre-wrap">
          <strong>{kind==="goal"?"Goal":"Decision"}</strong><p>{text}</p>
          <strong>Reason</strong><p>{reason}</p>
        </div>
        {!receipt && !checking && <section aria-label="AI briefing preview" className="space-y-1 rounded-lg bg-form-soft p-3">
          <h4 className="font-medium">AI briefing preview</h4>
          {review.impact.entry==="included"
            ? <p>This {noun} fits the current briefing for {scopeName[app]}. Ask AI checks again on each new request.</p>
            : review.impact.entry==="history-limit"
              ? <p role="alert">Approval is paused at the history limit. This protects existing guidance for {scopeName[app]}. Your draft is still here.</p>
              : <p role="alert">Ask AI would leave this {noun} out. Check for private details, instructions or long text before approval.</p>}
          {review.impact.otherOmissions>0 && <p role="alert">Other rules missing from this preview · {review.impact.otherOmissions}</p>}
          {(review.impact.entry==="withheld" || review.impact.otherOmissions>0) &&
            <p>Incomplete guidance pauses tasks. You can edit before approval.</p>}
          {review.impact.shared && <p>Shared rules also apply. Tasks for this edition will pause for review. Neither set has priority.</p>}
        </section>}
        {receipt ? <p role="status">Saved in Decisions and feedback. No task started.</p> :
          !checking && <p>Approval saves your exact words as original feedback and active project guidance. Earlier versions stay in history.</p>}
      </> : <>
        <p>Approved guidance can appear in future AI requests. Leave out private comments and customer details.</p>
        {!previous && <label className="grid gap-1">Entry type
          <select className="fm-field" disabled={busy} value={kind} onChange={event=>setKind(event.target.value==="goal"?"goal":"decision")}>
            <option value="decision">Decision</option><option value="goal">Goal</option>
          </select>
        </label>}
        <label className="grid gap-1">Your {noun}
          <textarea ref={entry} className="fm-field" rows={4} maxLength={4000} value={text} disabled={busy} onChange={event=>setText(event.target.value)}/>
        </label>
        <label className="grid gap-1">Your reason
          <textarea className="fm-field" rows={3} maxLength={4000} value={reason} disabled={busy} onChange={event=>setReason(event.target.value)}/>
        </label>
      </>}
      {busy && <p role="status">Checking…</p>}
      {notice && <p role="alert">{notice}</p>}
    </div>
  </FormDialog>;
}
