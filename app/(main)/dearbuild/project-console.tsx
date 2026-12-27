"use client";

import { useEffect, useId, useRef, useState } from "react";
import { FormButton } from "@/components/form";
import type { ProjectClient, ProjectCommand, ProjectReply } from "@/scripts/build/projects/console";
import type { RouteIssue } from "@/scripts/build/projects/project-pages";
import type { QuestionContext } from "@/scripts/build/projects/question-context";

type Detail = Extract<ProjectReply,{kind:"detail"}>["detail"];
type Manage = Extract<ProjectCommand,{action:"manage"}>["command"];
const permissions = ["read-context","read-guidance","register-work","receive-event","report-evidence"] as const;
const field = "block w-full min-w-0 mt-1 rounded-lg border p-2 bg-transparent";
const group = "grid min-w-0 gap-3 rounded-xl border p-4";

// Desktop consoles run on an intercepted local origin. Share only the locator.
// Never navigate to an address from a pasted link or include a login in it.
function featureLink(project:string,feature:string) {
  return "#"+project+"/feature/"+feature;
}
const identifier="[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const locator=new RegExp("^#(project-"+identifier+")/feature/("+identifier+")$");
function linkedFeature(value:string) {
  const match=locator.exec(value);
  if(match) return {action:"open" as const,project:match[1],feature:match[2]};
}

function OpenFeature({open}:{open:(command:ProjectCommand)=>void}) {
  const [invalid,setInvalid]=useState(false);
  return <details>
    <summary className="cursor-pointer">Open a feature link</summary>
    <form className="mt-2 grid min-w-0 gap-2" onSubmit={event=>{
      event.preventDefault();
      const value=String(new FormData(event.currentTarget).get("link")).trim();
      const target=linkedFeature(value.startsWith(location.origin+"/") ? value.slice(location.origin.length+1) : value);
      if(!target) return setInvalid(true);
      open(target);
    }}>
      <label>Feature link<input className={field} name="link" required autoComplete="off"
        spellCheck={false} aria-invalid={invalid} onChange={()=>setInvalid(false)} /></label>
      {invalid && <p role="alert">Paste the complete link from Copy feature link.</p>}
      <FormButton type="submit">Open feature</FormButton>
    </form>
  </details>;
}

function ShareFeature({link}:{link:string}) {
  const [state,setState]=useState<"ready"|"copied"|"manual">("ready");
  return <div className="grid min-w-0 justify-items-start gap-2">
    <FormButton size="sm" onClick={async()=>{
      try {
        await navigator.clipboard.writeText(link);
        setState("copied");
      } catch { setState("manual"); }
    }}>Copy feature link</FormButton>
    {state==="manual" && <label className="w-full">Copy this link
      <input className={field} readOnly value={link} ref={node=>node?.select()}/>
    </label>}
    {state!=="ready" && <p role="status">{state==="copied"?"Link copied. ":""}Project members can paste it in Projects → Open a feature link. Access stays the same.</p>}
  </div>;
}

type FeatureView = Extract<ProjectReply,{kind:"detail"}>;

function QuestionEvidence({context}:{context:QuestionContext}) {
  return <div className="mt-2 grid gap-2 text-sm">
    <p><strong>Goal</strong> · {context.outcome}</p>
    <p><strong>Success</strong> · {context.success}</p>
    <p><strong>{context.name}</strong> · {context.purpose}</p>
    {context.registrations.map(({outcome,latestCheck},i)=><div className="border-t pt-2" key={i}>
      <p>{outcome}</p>
      <p>{latestCheck.status==="missing"?"No reported check":
        latestCheck.status==="different-commit"?"Latest check covers another commit":
        <>{latestCheck.status==="reported-pass"?"Reported pass":"Reported failure"} · {latestCheck.check}</>}</p>
    </div>)}
    {!context.registrations.length && <p>No recent work found for this decision.</p>}
    {context.partial && <p>Showing up to three matches from the latest 20 records.</p>}
    <p>Reports do not confirm active work or deployment. Private feedback stays out.</p>
  </div>;
}

function AskAboutDecision({view,send}:{view:FeatureView;send:(input:ProjectCommand)=>void}) {
  const unsent=view.answer?.status==="withheld" && !!view.invitation;
  const questionId=useId();
  const [question,setQuestion]=useState(unsent?view.question??"":"");
  const [include,setInclude]=useState(false);
  const sending=useRef(false);
  const {detail}=view;
  if(!detail.controls || !detail.target) return null;
  if(view.answer && !unsent) {
    const {answer}=view;
    return <section aria-label="Codex response" tabIndex={-1} className="grid gap-2 border-t pt-3">
      <h4 className="font-semibold">Your question</h4>
      <p className="whitespace-pre-wrap">{view.question}</p>
      {answer.status==="answered"?<>
        <h4 className="font-semibold">Codex answer</h4>
        <p className="whitespace-pre-wrap">{answer.text}</p>
        <p className="text-sm">Based on decision {detail.history[0].number} · {detail.history[0].source}</p>
        {view.included && <details>
          <summary className="cursor-pointer">Goal and work sent with this question</summary>
          <QuestionEvidence context={view.included}/>
        </details>}
      </>:<p role="alert">{answer.status==="uncertain"?
        "Codex may have received this question. DearBuild will not send it again automatically.":
        "The question was not sent. Reopen this feature to check access, the latest decision and work."}</p>}
      {answer.status==="answered" && <FormButton size="sm" onClick={()=>send({
        action:"open",project:detail.project,feature:detail.target!.id,
      })}>Ask another question</FormButton>}
    </section>;
  }
  const invite=view.invitation;
  if(!invite) return null;
  return <details open={unsent || undefined}>
    <summary className="cursor-pointer font-medium">Ask Codex about this decision</summary>
    {unsent && <p role="alert" tabIndex={-1} aria-label="Codex response" className="mt-2">
      The question was not sent. Review the current details and choose what to include again.
    </p>}
    <form className="mt-3 grid min-w-0 gap-2" onSubmit={event=>{
      event.preventDefault();
      if(sending.current || !question.trim()) return;
      sending.current=true;
      send({action:"ask",project:detail.project,token:invite.token,question,
        ...(include && invite.context?{includeContext:true as const}:{})});
    }}>
      <div>
        <label htmlFor={questionId}>Your question</label>
        <textarea id={questionId} className={field} required maxLength={8000} rows={3}
          autoComplete="off" value={question} onChange={event=>setQuestion(event.target.value)}/>
      </div>
      <p className="text-sm">Send your question and decision {detail.history[0].number}, including its reason and source,
        to {invite.model} via {invite.provider}. Codex can read project files. This starts a new read-only conversation.</p>
      {invite.context && <details className="rounded-lg border p-3">
        <summary className="cursor-pointer">{include?"Goal and work included":"Preview goal and related work"}</summary>
        <p className="mt-2 text-sm">Codex can read the project map. Only this option adds work reports to the prompt.</p>
        <QuestionEvidence context={invite.context}/>
        <label className="mt-2 flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={include} onChange={event=>setInclude(event.target.checked)}/>
          Include this context in my question
        </label>
      </details>}
      <FormButton type="submit" disabled={!question.trim()}>Send question</FormButton>
    </form>
  </details>;
}

function DecisionRevision({decision,version}:{decision:Detail["history"][number];version:number}) {
  return <>
    <p>Decision {decision.number} · Feature revision {decision.version} ·{" "}
      <time dateTime={decision.recorded}>{new Date(decision.recorded).toLocaleString()}</time>
    </p>
    {decision.version!==version && <p className="text-sm text-form-muted [overflow-wrap:anywhere]">
      At decision time · {decision.name} · {decision.purpose} · {decision.route??"No page"}
    </p>}
  </>;
}

function FeatureDecision({view,send,change,back}:{view:FeatureView;send:(input:ProjectCommand)=>void;change:(value:Manage)=>void;back:()=>void}) {
  const {detail}=view;
  const [withdraw,setWithdraw]=useState(false);
  const [draft,setDraft]=useState<Extract<Manage,{action:"decision"}>>();
  const current=detail.history[0];
  const target=detail.target;
  if(!target) return null;
  const status=!current?"No decision yet":!current.rule?"Withdrawn":
    current.version===target.version?"Current":"Needs review after a feature change";
  return <section className={group} aria-label="Feature decision">
    <h3 className="font-semibold">{target.name} · {status}</h3>
    <p>{target.purpose}</p>
    <p className="text-sm">Feature revision {target.version} · {target.route??"No page"}</p>
    {current && <>
      <DecisionRevision decision={current} version={target.version}/>
      {current.rule && <p>{current.rule}</p>}
      <p>Reason · {current.reason}</p>
      <p>Source · {current.source}</p>
    </>}
    <AskAboutDecision key={view.invitation?.token} view={view} send={send}/>
    {detail.controls?.receipts===null && <p role="status">Codex receipts are unavailable. Questions are paused.</p>}
    {!!detail.controls?.receipts?.length && <details>
      <summary className="cursor-pointer">Recent Codex questions</summary>
      <p className="mt-2 text-sm">Up to 20 approvals on this computer. Receipts omit the question and answer.</p>
      <ol aria-label="Question receipts">
        {detail.controls.receipts.map((row,index)=><li className="mt-2 border-t pt-2" key={index}>
          <p>Decision {row.decision} · Feature revision {row.version}</p>
          {row.included && <p className="text-sm">Goal and work included</p>}
          <p className="text-sm">{row.model} via {row.provider} · <time dateTime={new Date(row.at).toISOString()}>
            {new Date(row.at).toLocaleString()}
          </time></p>
          <p>{row.status==="completed"?"Codex completed the answer.":
            row.status==="accepted"?"Codex accepted the question. Completion is unconfirmed.":
            "You approved the question. Delivery is unconfirmed."}</p>
        </li>)}
      </ol>
    </details>}
    <div className="flex flex-wrap items-start gap-2">
      <ShareFeature link={featureLink(detail.project,target.id)}/>
      <FormButton size="sm" onClick={back}>Back to project</FormButton>
    </div>
    {detail.history.length>1 && <details>
      <summary>Earlier decisions</summary>
      {detail.history.slice(1).map(previous=><div key={previous.number} className="mt-2 border-t pt-2">
        <DecisionRevision decision={previous} version={target.version}/>
        <p>{previous.rule??"Withdrawn"}</p><p>{previous.reason}</p><p>Source · {previous.source}</p>
      </div>)}
      {detail.history.length===50 && <p>Only the latest 50 entries appear here. The owner can export the complete history.</p>}
    </details>}
    {detail.controls && <details>
      <summary className="cursor-pointer">{current?.rule?"Change or withdraw decision":"Add decision"}</summary>
      <form className="mt-3 grid gap-3" onSubmit={event=>{
        event.preventDefault();
        const fields=new FormData(event.currentTarget);
        const get=(name:string)=>String(fields.get(name)).trim();
        setDraft({action:"decision",feature:target.id,version:target.version,previous:current?.number??0,
          rule:withdraw?null:get("rule"),reason:get("reason"),source:get("source")});
      }} onChange={()=>setDraft(undefined)}>
        {current?.rule && <label><input type="checkbox" checked={withdraw}
          onChange={event=>setWithdraw(event.currentTarget.checked)}/> Withdraw this decision</label>}
        {!withdraw && <label>Project rule<input name="rule" className={field} maxLength={500} required pattern=".*\S.*"/></label>}
        <label>Reason<input name="reason" className={field} maxLength={500} required pattern=".*\S.*"/></label>
        <label>Source reference<input name="source" className={field} maxLength={500} required pattern=".*\S.*"/></label>
        <FormButton type="submit">Review decision</FormButton>
      </form>
      {draft && <section tabIndex={-1} ref={element=>element?.focus()} className="mt-3 grid gap-2">
        <p>{draft.rule??"Withdraw the current rule"} · {draft.reason} · {draft.source}</p>
        <p>Members can read this permanent record. Devices with guidance access can read the current rule, reason and source.</p>
        <FormButton onClick={()=>change(draft)}>{draft.rule?"Approve decision":"Confirm withdrawal"}</FormButton>
        <FormButton onClick={()=>setDraft(undefined)}>Cancel</FormButton>
      </section>}
    </details>}
  </section>;
}

type ReceiptReply=Extract<ProjectReply,{kind:"work-receipt"}>;
function FindWorkReceipt({detail,busy,reply,send,clear}:{
  detail:Detail;busy:boolean;reply?:ReceiptReply;send:(input:ProjectCommand)=>void;clear:()=>void;
}) {
  const {controls,project}=detail;
  if(!controls) return null;
  const {generation}=controls;
  const result=reply?.project===project && reply.generation===generation ? reply : undefined;
  const receipt=result?.receipt;
  return <details onToggle={event=>{if(!event.currentTarget.open) clear();}}>
    <summary className="cursor-pointer">Find a work receipt</summary>
    <form className="mt-2 grid gap-2" onSubmit={event=>{
      event.preventDefault();
      const id=String(new FormData(event.currentTarget).get("event")).trim().toLowerCase();
      send({action:"work-receipt",project,generation,event:id});
    }}>
      <label>Registration event ID
        <input className={field} name="event" autoComplete="off" spellCheck={false} required readOnly={busy}
          pattern={identifier} maxLength={36} title="Enter the 36-character registration ID."
          onChange={event=>{event.currentTarget.value=event.currentTarget.value.toLowerCase();clear();}}/>
      </label>
      <FormButton type="submit" disabled={busy}>Check receipt</FormButton>
    </form>
    {result && <div role="status" className="mt-3 grid gap-1">
      {receipt ? <>
        <strong>Work registered · {receipt.harness==="t3"?"T3 Code":"External"}</strong>
        <time dateTime={receipt.registered}>{new Date(receipt.registered).toLocaleString()}</time>
        <p>{receipt.outcome??"The registration text has expired."}</p>
        {receipt.basis && <>
          <a className="underline" href={featureLink(project,receipt.basis.feature)}>Open {receipt.basis.name}</a>
          <p>Feature revision {receipt.basis.version} · Decision {receipt.basis.number}</p>
          <p>{receipt.basis.current?"Matches the latest decision at last check.":"Earlier guidance. Check the current decision before continuing."}</p>
        </>}
        {receipt.feedbackAt && <p>Latest feedback · <time dateTime={receipt.feedbackAt}>
          {new Date(receipt.feedbackAt).toLocaleString()}</time></p>}
        {receipt.check ? <p>
          <strong>{receipt.check.passed?"Reported pass":"Reported failure"}</strong> · <code>{receipt.check.commit}</code>
          <br/><time dateTime={receipt.check.at}>{new Date(receipt.check.at).toLocaleString()}</time>
        </p> : receipt.outcome && <p>No retained check for this registration.</p>}
        <p>Check the original connection before retrying. A backup can miss later changes. This receipt cannot confirm a release.</p>
      </> : <p>No matching registration in this project. A backup can miss later work. Check the original connection before retrying.</p>}
    </div>}
  </details>;
}

function RecentWork({detail,children}:{detail:Detail;children?:React.ReactNode}) {
  if(!detail.controls) return null;
  const {items,partial}=detail.controls.work;
  const time=(at:string)=><time dateTime={at}>{new Date(at).toLocaleString()}</time>;
  return <section aria-label="Recent work" className={group}>
    <h3 className="font-semibold">{detail.target?"Work for "+detail.target.name:"Recent project work"}</h3>
    {!items.length?<p>{detail.target?"No retained work links to this feature.":"No retained work yet."}</p>:<>
      <p>Latest feedback and check for each registration. Devices report these results. They do not confirm a release.</p>
      {items.map(({basis,registered,harness,outcome,feedback,evidence},index)=>
        <details key={index} className="min-w-0 border-t pt-2">
          <summary className="cursor-pointer">
            {outcome}
            <span className="block text-sm">{harness==="t3"?"T3 Code":"External"} · {time(registered)} · {evidence?
              (evidence.passed?"Reported pass":"Reported failure"):"No reported check"}</span>
          </summary>
          <div className="mt-2 grid gap-2">
            {basis?<>
              <p>{basis.original??"Feature unavailable"} · Feature revision {basis.version} · Decision {basis.number}</p>
              {basis.name && basis.name!==basis.original && <p>Current name · {basis.name}</p>}
              <p>{basis.current?"Matches the latest decision at last check.":"Earlier guidance. Check the current decision before continuing."}</p>
            </>:<p>No decision linked.</p>}
            {feedback && <p>Feedback · {time(feedback.at)}<br/>{feedback.text}</p>}
            {evidence && <p>Check · {time(evidence.at)}<br/>{evidence.check} · <code>{evidence.commit.slice(0,12)}</code></p>}
          </div>
        </details>)}
      {partial && <p>Showing the 20 most recent registrations. Open the private export for older records.</p>}
    </>}
    {children}
  </section>;
}

function repeatedLabels(labels:string[]) {
  const seen=new Set<string>(), repeated=new Set<string>();
  const key=(value:string)=>value.replace(/\s+/g," ").trim().toLowerCase();
  for(const label of labels) {
    const value=key(label);
    if(seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return (label:string)=>repeated.has(key(label));
}

function projectCode(project:string) {
  return project.slice("project-".length,"project-".length+8);
}

function ProjectChoices({projects,open}:{
  projects:Extract<ProjectReply,{kind:"list"}>["projects"];open:(project:string)=>void;
}) {
  const ambiguous=repeatedLabels(projects.map(p=>p.name));
  const sharedCode=repeatedLabels(projects.map(p=>projectCode(p.project)));
  return projects.map(p=>{
    const code=projectCode(p.project);
    const context=p.role==="OWNER" ? p.context : p.context+" · "+(sharedCode(code)?p.project:code);
    return <FormButton key={p.project} style={{whiteSpace:"normal",minWidth:0}} onClick={()=>open(p.project)}>
      <span className="min-w-0">{p.name} · {p.role}
        {ambiguous(p.name) && <span className="block text-sm font-normal">{context}</span>}
      </span>
    </FormButton>;
  });
}

function ProjectMap({detail,send,focusEditor}:{
  detail:Detail;send:(input:ProjectCommand)=>void;focusEditor:()=>void;
}) {
  const [query,setQuery]=useState("");
  const [unlinked,setUnlinked]=useState(false);
  const {features,pages,project,selected,controls}=detail;
  // Use the entire map so a search cannot remove the distinguishing page.
  const label=(feature:Detail["features"][number])=>feature.name+" · "+feature.purpose;
  const ambiguous=repeatedLabels(features.map(label));
  const link=(feature:Detail["features"][number])=>
    <a key={feature.id} className="underline" href={featureLink(project,feature.id)}
      onClick={e=>{if(e.currentTarget.hash===location.hash) send({action:"open",project,feature:feature.id});}}>
      {label(feature)}{ambiguous(label(feature)) && " · "+(feature.route??"No page")}
    </a>;
  if(selected) {
    const matches=features.filter(feature=>feature.route===selected.route);
    return <section className={group} aria-label="Selected page">
      <h3 className="font-semibold">Selected page · {selected.route}</h3>
      {matches.length ? matches.map(link) : <p>No confirmed features on this page.</p>}
      {controls && <FormButton onClick={focusEditor}>Add feature to this page</FormButton>}
      <FormButton onClick={()=>send({action:"open",project})}>Back to project</FormButton>
    </section>;
  }
  const term=query.trim().toLowerCase();
  const matches=(value:string)=>value.toLowerCase().includes(term);
  const counts=new Map<string,number>();
  const matchedRoutes=new Set<string>();
  const reasons=new Map<string,string>();
  if(term && !unlinked) for(const {feature,rule,reason} of detail.searchRules){
    if(matches(rule)) reasons.set(feature,"Decision · "+rule);
    else if(matches(reason)) reasons.set(feature,"Reason · "+reason);
  }
  const results=features.filter(({id,name,purpose,route})=>matches(name)||matches(purpose)||matches(route??"")||reasons.has(id));
  for(const {route} of features) if(route) counts.set(route,(counts.get(route)??0)+1);
  for(const {route} of results) if(route) matchedRoutes.add(route);
  const routes=pages.filter(page=>(!unlinked||!counts.has(page.route)) &&
    (matches(page.name)||matches(page.route)||matchedRoutes.has(page.route)));
  return <>
    {controls?.changed && <FormButton onClick={()=>send({action:"review-pages",project,generation:controls.generation})}>
      Review page changes
    </FormButton>}
    {!!(pages.length||features.length) && <label>Find a feature or page
      <input className={field} type="search" value={query} onChange={event=>setQuery(event.target.value)}
        placeholder={unlinked?"Name or route":"Name, route, purpose, decision or reason"}/>
    </label>}
    {!!pages.length && !!counts.size && <label><input type="checkbox" checked={unlinked}
      onChange={event=>setUnlinked(event.target.checked)}/> Unlinked pages only</label>}
    {!unlinked && <>
      <h3>Confirmed features</h3>
      {results.length ? results.map(feature=><div key={feature.id} className="min-w-0">
        {link(feature)}
        {reasons.has(feature.id) && <p className="text-sm text-form-muted">{reasons.get(feature.id)}</p>}
      </div>) : <p>{term?"No matching features.":"No confirmed features yet."}</p>}
    </>}
    <h3>Proposed pages</h3>
    <p>Saved commit · {detail.revision}</p>
    {routes.map(page=>{
      const count=counts.get(page.route)??0;
      return <div key={page.id} className="grid min-w-0 items-center gap-1 sm:grid-cols-[1fr_auto]">
        <FormButton style={{whiteSpace:"normal",minWidth:0}} aria-describedby={page.id}
          onClick={()=>send({action:"open",project,page:page.id})}>
          {page.name} · {page.route}
        </FormButton>
        <span id={page.id} className="text-sm text-form-muted">{count===0?"Unlinked":count===1?"1 feature":count+" features"}</span>
      </div>;
    })}
    {!routes.length && <p role="status">{term?"No matching pages.":unlinked?"All pages have features.":"No proposed pages."}</p>}
  </>;
}

function ReaderSetup({detail,send,checked}:{
  detail:Detail;send:(command:ProjectCommand)=>void;checked?:boolean;
}) {
  const [confirm,setConfirm]=useState(false);
  const c=detail.controls;
  if(!c?.local) return null;
  const {publicKey,paired,revoked}=c.local;
  const decision=detail.history[0];
  return <section className={group} aria-label="Local coding tool">
    <h3 className="text-lg font-semibold">Local coding tool · Read only</h3>
    {revoked ? <p>This key is unavailable. Ask the operator for a new reader.</p> :
      !paired ? <>
        <p>Let the tool read this project’s goal, page map, features and current decisions. It cannot change work or run code through this connection.</p>
        {!confirm ? <FormButton onClick={()=>setConfirm(true)}>Review reader</FormButton> :
          <div className="grid gap-2" tabIndex={-1} ref={element=>element?.focus()}>
            <p>Check this public key against the one on the enrolled device.</p>
            <code>{publicKey}</code>
            <FormButton onClick={()=>send({action:"manage",project:detail.project,generation:c.generation,
              command:{action:"pair",device:{harness:"external",publicKey,capabilities:["read-context","read-guidance"]}}})}>
              Pair read-only tool
            </FormButton>
            <FormButton onClick={()=>setConfirm(false)}>Cancel</FormButton>
          </div>}
      </> : c.paused ? <>
        <p>Reader paired. Review the project limits before you activate connections for all devices.</p>
        <FormButton onClick={()=>document.querySelector<HTMLInputElement>('input[name="paused"]')?.focus()}>Go to connection limits</FormButton>
      </> : <>
        <p>Save the profile on this Mac and read the map{detail.target?" and the selected feature’s guidance":""}.
          This uses up to {detail.target?3:2} requests. No AI question is sent.</p>
        <FormButton onClick={()=>send({action:"check-reader",project:detail.project,generation:c.generation,
          device:paired,feature:detail.target?.id})}>Save profile and check access</FormButton>
        {checked!==undefined && <div role="status" tabIndex={-1} ref={element=>element?.focus()}>
          {checked ? <>
            <p>Last check passed · {detail.pages.length} {detail.pages.length===1?"page":"pages"} · {detail.features.length} {detail.features.length===1?"feature":"features"}</p>
            {detail.target && <p>{decision?.rule && decision.version===detail.target.version?
              "Decision "+decision.number+" received · "+decision.rule:"No current rule for this feature."}</p>}
          </> : <p>Could not verify access. The profile may have been saved. Check the connector, key and remaining request limit.</p>}
        </div>}
      </>}
  </section>;
}

function OwnerSettings({controls:c,detail,change,editorId}:{
  detail:Detail;controls:NonNullable<Detail["controls"]>;change:(value:Manage)=>void;editorId:string;
}) {
  const [pending,setPending] = useState<Manage>();
  const [device,setDevice] = useState("");
  return <>
    <form className={group} onSubmit={event=>{
      event.preventDefault();
      const f=new FormData(event.currentTarget);
      setPending({action:"feature",name:String(f.get("name")).trim(),purpose:String(f.get("purpose")).trim(),
        route:String(f.get("route"))||null,previous:detail.target?{id:detail.target.id,version:detail.target.version}:null});
    }}>
      <h3>{detail.target?"Edit feature":"Add feature"}</h3>
      <label>Feature name<input id={editorId} className={field} name="name" required maxLength={100} defaultValue={detail.target?.name}/></label>
      <label>Purpose<input className={field} name="purpose" required maxLength={500} defaultValue={detail.target?.purpose}/></label>
      <label>Page<select className={field} name="route" defaultValue={detail.target?.route??detail.selected?.route??""}>
        <option value="">No page</option>{detail.pages.map(p=><option key={p.id}>{p.route}</option>)}
      </select></label>
      <FormButton type="submit">Review feature</FormButton>
    </form>
    <h3 className="text-lg font-semibold">Connections · {c.paused?"Paused":"Active"}</h3>
    <form className={group} onSubmit={event=>{
      event.preventDefault();
      const f=new FormData(event.currentTarget);
      setPending({action:"policy",dailyLimit:Number(f.get("limit")),retentionDays:Number(f.get("days")),
        paused:f.has("paused"),reviewedDevices:c.devices.map(d=>d.id)});
    }}>
      <label><input name="paused" type="checkbox" defaultChecked={c.paused}/> Pause all devices</label>
      <label>Requests per 24 hours<input className={field} type="number" name="limit" min={1} max={500} required defaultValue={c.daily}/></label>
      <label>Keep text for days<input className={field} type="number" name="days" min={1} max={365} required defaultValue={c.days}/></label>
      <FormButton type="submit">Review limits</FormButton>
    </form>
    <section className={group}>
      <h3>Reviewers</h3>
      <p>Reviewers can see the brief, pages, features and decision history. Only owners can manage connections.</p>
      {c.reviewers.map(r=><FormButton key={r.id} onClick={()=>setPending({action:"reviewer",subject:r.id,enabled:!r.active})}>
        {r.active?"Remove":"Invite"} {r.name}
      </FormButton>)}
    </section>
    <section className={group}>
      <h3>Devices</h3>
      {c.devices.map(d=><div key={d.id}>
        <p>{d.harness} · {d.id}</p><p>{d.capabilities.join(", ")}</p>
        {!c.paused && <details className="my-2 min-w-0">
          <summary className="cursor-pointer">Device setup</summary>
          <p>Check the public key. Save this profile as profile.json in the device’s private folder. Replace it after a policy or page map change.</p>
          <textarea className={field} readOnly aria-label={"Connection profile for "+d.id} rows={5}
            onFocus={event=>event.currentTarget.select()}
            value={JSON.stringify({version:1,project:detail.project,repository:c.repository,generation:c.generation,
              device:d.id,harness:d.harness,publicKey:d.publicKey,capabilities:d.capabilities},null,2)}/>
        </details>}
        <FormButton onClick={()=>setPending({action:"revoke",id:d.id})}>Revoke device</FormButton>
      </div>)}
      <form className="grid min-w-0 gap-3" onSubmit={event=>{
        event.preventDefault();
        const f=new FormData(event.currentTarget);
        const info={harness:f.get("harness")==="t3"?"t3" as const:"external" as const,
          publicKey:String(f.get("key")).trim(),capabilities:permissions.filter(p=>f.has(p))};
        setPending(device?{action:"rotate",id:device,device:info}:{action:"pair",device:info});
      }}>
        <label>Connection<select className={field} value={device} onChange={e=>setDevice(e.target.value)}>
          <option value="">New device</option>{c.devices.map(d=><option key={d.id} value={d.id}>Replace {d.id}</option>)}
        </select></label>
        <label>Harness<select className={field} name="harness"><option value="t3">T3 Code</option><option value="external">External</option></select></label>
        <label>Ed25519 public key (SPKI, base64)<input className={field} name="key" autoComplete="off" required pattern="MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=" maxLength={60}/></label>
        {permissions.map(p=><label key={p}><input type="checkbox" name={p}/> {p}</label>)}
        <FormButton type="submit">Review device</FormButton>
      </form>
      <FormButton onClick={()=>change({action:"export"})}>View private export</FormButton>
      <FormButton onClick={()=>setPending({action:"disconnect"})}>Disconnect all devices</FormButton>
    </section>
    {pending && <section className={group} role="region" aria-label="Confirm change" ref={element=>element?.focus()} tabIndex={-1}>
      {pending.action==="feature" && <p>{pending.previous?"Update":"Add"} {pending.name} · {pending.purpose} · {pending.route??"No page"}. Members and authorized readers will see this.{pending.previous && " A current rule will need another review."}</p>}
      {pending.action==="policy" && <p>{pending.paused?"Pause":"Activate"} connections with {pending.dailyLimit} requests per day. Keep event text for {pending.retentionDays} days. Decisions and feature history stay on record.</p>}
      {pending.action==="policy" && !pending.paused && (c.devices.length ? <>
        <p>These devices will have access after you update their profiles.</p>
        <ul className="space-y-2">{c.devices.map(d=><li key={d.id}>
          <strong>{d.harness==="t3"?"T3 Code":"External"}</strong> · {d.id}
          <p>{d.capabilities.join(", ")}</p>
        </li>)}</ul>
      </> : <p>No devices are paired.</p>)}
      {pending.action==="reviewer" && <p>{pending.enabled?"Grant":"Remove"} review access for {c.reviewers.find(r=>r.id===pending.subject)?.name}?</p>}
      {pending.action==="revoke" && <p>Revoke {pending.id}?</p>}
      {pending.action==="disconnect" && <p>Revoke all device keys and pause connections? Saved receipts remain.</p>}
      {"device" in pending && <p>{pending.action==="rotate"?"Replace "+pending.id:"Pair"} · {pending.device.harness} · {pending.device.publicKey} · {pending.device.capabilities.join(", ")||"Select at least one permission."}</p>}
      <FormButton disabled={"device" in pending && !pending.device.capabilities.length} onClick={()=>change(pending)}>Confirm change</FormButton>
      <FormButton onClick={()=>setPending(undefined)}>Cancel</FormButton>
    </section>}
  </>;
}

function PageConflicts({issues,action}:{issues:Record<string,RouteIssue>;action:"registration"|"updating"}) {
  const messages={
    repeatedParameter:"Use a different name for each parameter in this route.",
    restPosition:"Put the catch-all parameter at the end of the route.",
    parentOverlap:"An optional catch-all also matches the parent page. Keep only one.",
    restConflict:"Use one catch-all pattern under this parent.",
    parameterConflict:"Use the same parameter name at this position in all routes."
  };
  return <>{Object.entries(issues).map(([route,reason])=><p key={route}>
    {reason==="duplicate" ? <>Resolve duplicate route {route} before {action}.</> : <><strong>{route}</strong> · {messages[reason]}</>}
  </p>)}</>;
}

function MapCoverage({coverage}:{coverage:Extract<ProjectReply,{kind:"preview"}>["draft"]["coverage"]}) {
  const messages={
    empty:"This commit has no files. You can add features without linking a page.",
    unrecognized:"No standard Next.js pages found. You can add features without linking a page.",
    partial:"Some page names could not be mapped. Check the list before you continue.",
    recognized:"These pages come from file names in the approved commit. Live pages can differ.",
  };
  return <p className="text-sm text-form-muted">{messages[coverage]}</p>;
}

// A trusted host supplies one private session. Changing it discards all local state.
export function ProjectConsole({request}:{request:ProjectClient}) {
  const [view,setView]=useState<Exclude<ProjectReply,ReceiptReply>>();
  const [receipt,setReceipt]=useState<ReceiptReply>();
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  const [asking,setAsking]=useState(false);
  const active=useRef(0);
  const heading=useRef<HTMLHeadingElement>(null);
  const editorId=useId();
  async function send(input:ProjectCommand) {
    const id=++active.current;
    setAsking(input.action==="ask");
    setBusy(true);
    setFailed(false);
    setReceipt(undefined);
    // A receipt check stays on the project so unsaved edits survive.
    if(input.action!=="work-receipt") setView(undefined);
    try {
      let result=await request(input);
      if(id!==active.current) return;
      if(result.kind==="registered") result=await request({action:"open",project:result.project});
      // Pairing and changing limits return the project overview. Reopen the
      // selection with fresh authority so a reader check includes its rule.
      if(input.action==="manage" && (input.command.action==="pair" || input.command.action==="policy") &&
        view?.kind==="detail" && view.detail.project===input.project && view.detail.target &&
        result.kind==="detail" && !("devicesChanged" in result) && result.detail.project===input.project && result.detail.controls?.local?.paired) {
        result=await request({action:"open",project:input.project,feature:view.detail.target.id});
      }
      if(id===active.current) {
        if(result.kind==="work-receipt") {
          if(input.action!=="work-receipt" || result.project!==input.project ||
            result.generation!==input.generation || result.event!==input.event) throw Error();
          setReceipt(result);
          return;
        }
        const hash=result.kind==="detail" && result.detail.target ?
          featureLink(result.detail.project,result.detail.target.id) : "";
        if(location.hash!==hash) history.replaceState(null,"",location.pathname+hash);
        setView(result);
      }
    } catch {
      if(id===active.current) {
        setView(undefined);
        setFailed(true);
      }
    } finally {
      if(id===active.current) setBusy(false);
    }
  }
  useEffect(()=>{
    const navigate=()=>{
      void send(linkedFeature(location.hash)??{action:"list"});
    };
    navigate();
    window.addEventListener("hashchange",navigate);
    return ()=>{++active.current;window.removeEventListener("hashchange",navigate);};
  },[request]);
  useEffect(()=>{
    if(view?.kind==="detail" && view.readerChecked!==undefined) {
      document.querySelector<HTMLElement>('[aria-label="Local coding tool"] [role="status"]')?.focus();
    } else if(view?.kind==="detail" && view.answer) {
      document.querySelector<HTMLElement>('[aria-label="Codex response"]')?.focus();
    } else if(view||failed) heading.current?.focus();
  },[view,failed]);
  return <section className="mx-auto grid max-w-2xl min-w-0 gap-4 p-4 [overflow-wrap:anywhere]" aria-busy={busy}>
    <h2 className="text-xl font-semibold" tabIndex={-1} ref={heading}>{view?.kind==="detail"?view.detail.brief.name:"Projects"}</h2>
    {view?.kind==="detail" && <p className="text-sm text-form-muted">
      {view.detail.controls?.repository ?? "Project "+projectCode(view.detail.project)}
    </p>}
    {busy && <p role="status">{asking?"Checking the decision and waiting for Codex…":"Checking access…"}</p>}
    {failed && <p role="alert">{asking?"Cannot confirm the answer. Reopen the feature to check access and the current decision. No automatic retry.":
      "Cannot confirm this request. Check access and reopen the project before trying again."}</p>}
    {!busy && view?.kind!=="list" && <FormButton onClick={()=>{if(location.hash) history.replaceState(null,"",location.pathname); void send({action:"list"});}}>All projects</FormButton>}
    {view?.kind==="list" && <>
      <OpenFeature open={send}/>
      <ProjectChoices projects={view.projects} open={project=>send({action:"open",project})}/>
      {!view.projects.length && <p>No projects available.</p>}
      {!!view.sources.length && <form className={group} onSubmit={e=>{
        e.preventDefault();
        const f=new FormData(e.currentTarget);
        const get=(name:string)=>String(f.get(name)).trim();
        void send({action:"preview",source:get("source"),brief:{name:get("name"),audience:get("audience"),outcome:get("outcome"),success:get("success")}});
      }}>
        <h3>Add project</h3>
        <label>Approved repository<select name="source" required className={field}>{view.sources.map(s=><option key={s}>{s}</option>)}</select></label>
        {Object.entries({name:"Project name",audience:"Who is it for?",outcome:"What should they achieve?",success:"How will you check success?"}).map(([name,label])=>
          <label key={name}>{label}<input name={name} required pattern=".*\S.*" maxLength={name==="name"?80:400} className={field}/></label>)}
        <FormButton type="submit">Preview pages</FormButton>
      </form>}
    </>}
    {view?.kind==="preview" && <>
      <h3>Review {view.draft.brief.name}</h3>
      <p>{view.draft.repository} · {view.draft.revision}</p>
      <p>{view.draft.origin ?? "No site linked"}</p>
      <p>{view.draft.brief.audience} · {view.draft.brief.outcome} · {view.draft.brief.success}</p>
      <p>{view.draft.pages.length} proposed {view.draft.pages.length===1?"page":"pages"}. Connections start paused.</p>
      <MapCoverage coverage={view.draft.coverage}/>
      {view.draft.pages.map(p=><p key={p.route}>{p.name} · {p.route}</p>)}
      <PageConflicts issues={view.draft.issues} action="registration"/>
      <FormButton disabled={!!view.draft.gaps.length} onClick={()=>send({action:"confirm",token:view.token})}>Register project</FormButton>
    </>}
    {view?.kind==="pages" && <section className={group} aria-label="Page changes">
      <h3>Page changes for {view.changes.name}</h3>
      <p>{view.changes.repository}</p>
      <p>Saved commit · {view.changes.previous}</p>
      <p>Proposed commit · {view.changes.revision}</p>
      <p>{view.changes.total} proposed {view.changes.total===1?"page":"pages"}</p>
      <MapCoverage coverage={view.changes.coverage}/>
      {!view.changes.gaps.length && !view.changes.added.length && !view.changes.removed.length && <p>The proposed routes are unchanged.</p>}
      {view.changes.added.map(route=><p key={route}>Added · {route}</p>)}
      {view.changes.removed.map(route=><p key={route}>Removed · {route}</p>)}
      <PageConflicts issues={view.changes.issues} action="updating"/>
      {!!view.changes.linked.length && <p>Review these features before updating. Choose another page or select No page.</p>}
      {view.changes.linked.map(item=><p key={item.id}>
        <a className="underline" href={featureLink(view.project,item.id)}>{item.name} · {item.purpose} · Missing page {item.route}</a>
      </p>)}
      <FormButton onClick={()=>send({action:"open",project:view.project})}>Back to project</FormButton>
      {view.token && <>
        <p>Features and decisions stay unchanged. Replace the connection profile on each device after this update.</p>
        <FormButton onClick={()=>send({action:"update-pages",project:view.project,token:view.token!})}>Update page map</FormButton>
      </>}
    </section>}
    {view?.kind==="detail" && <>
      {"devicesChanged" in view && <p role="alert">The device list changed. No limits changed. Review the devices and limits again.</p>}
      <ReaderSetup detail={view.detail} send={send} checked={view.readerChecked}/>
      <FeatureDecision view={view} send={send} back={()=>send({action:"open",project:view.detail.project})} change={command=>send({
        action:"manage",project:view.detail.project,generation:view.detail.controls!.generation,command
      })}/>
      {view.detail.target ? <RecentWork detail={view.detail}/> :
        <p>{view.detail.brief.audience} · {view.detail.brief.outcome} · {view.detail.brief.success}</p>}
      {view.detail.target && view.detail.controls && <FormButton onClick={()=>document.getElementById(editorId)?.focus()}>
        Go to feature editor
      </FormButton>}
      <ProjectMap detail={view.detail} send={send} focusEditor={()=>document.getElementById(editorId)?.focus()}/>
      {!view.detail.target && <RecentWork detail={view.detail}>
        <FindWorkReceipt detail={view.detail} busy={busy} reply={receipt} send={send} clear={()=>setReceipt(undefined)}/>
      </RecentWork>}
      {view.detail.controls && <OwnerSettings editorId={editorId} detail={view.detail} controls={view.detail.controls} change={command=>send({
        action:"manage",project:view.detail.project,generation:view.detail.controls!.generation,command
      })}/>}
    </>}
    {view?.kind==="export" && <label>Private export<textarea className={field} rows={12} readOnly value={view.data}/></label>}
  </section>;
}
