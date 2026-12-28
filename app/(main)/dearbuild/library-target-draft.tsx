"use client";

import {useState, type ReactNode} from "react";
import {FormButton} from "@/components/form";
import type {OverviewCitation} from "@/lib/build/product-overview-api";
import {LookupOverview} from "./owner-lookup-evidence";
import {ThreadRecall} from "./thread-recall";
import {LookupHistory} from "./owner-lookup-history";
import type {ChatSummary} from "./owner-chat-session";
import type {LookupProduct} from "./owner-lookup-read";

export function LibraryPickerLink() {
  return <a className="inline-block py-2 text-sm font-medium text-form-accent" target="_blank" rel="noopener noreferrer"
    href="/studio/library?dearbuild=plan">Pick a Library control to change ↗</a>;
}

// Keep the same pilot identities as the Library link editor. A draft can
// request context without creating a catalog link or filing a comment.
const libraryIds = new Set(["studio-library", "studio-source-import", "studio-source-search"]
  .map(id => "pilot-20261220-" + id));
export function libraryDraftProducts(products: LookupProduct[]) {
  return products.filter(p => p.kind === "feature" && p.app === "both" &&
    p.primaryArea === "Studio" && libraryIds.has(p.id));
}

// Titles and inferred topics never select a destination. The owner opens a
// recent Ask only conversation and checks its contents before drafting.
export function matchesLibraryChat(chat:ChatSummary, item:LookupProduct) {
  return chat.app==="estio" && !chat.task && !chat.askWaiting && !chat.pending &&
    chat.productId===item.id && chat.productRevision===item.revision;
}

export function LibraryTargetDraft({target, selection, select, products, busy, occupied, askAvailable, prepare, dismiss, refresh, relatedWork, chats, openChat}: {
  chats?: ChatSummary[]; openChat?: (chat:ChatSummary)=>void;
  selection: string; select: (value: string) => void;
  target: string; products: LookupProduct[]; busy: boolean; occupied: boolean;
  refresh?: () => void;
  relatedWork?: (item: LookupProduct) => ReactNode;
  askAvailable: boolean;
  prepare: (mode: "ask" | "review", item?: LookupProduct) => void; dismiss: () => void;
}) {
  const options = libraryDraftProducts(products);
  const key = (item: LookupProduct) => item.id + ":" + item.revision;
  const item = options.find(p => key(p) === selection);
  const stale = !!selection && !item;
  const recent = item && openChat ? chats?.filter(chat=>matchesLibraryChat(chat,item)) : undefined;
  return <section aria-label="Library selection" className="space-y-2 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
    <strong>Reviewer-reported · {target}</strong>
    <p>{options.length > 0 && "Choose a feature to check prior work and recent chats. "}No Library content is attached.</p>
    {!!options.length && <label className="fm-label">Product context
      <select className="fm-field max-w-full" value={selection} disabled={busy}
        onChange={event => select(event.target.value)}>
        <option value="">No feature</option>
        {options.map(p => <option key={key(p)} value={key(p)}>{p.name} · revision {p.revision}</option>)}
      </select>
    </label>}
    {stale && <p role="alert">This feature changed. Choose again or remove the selection.</p>}
    {item && refresh && <LibraryFeatureReview key={key(item)} item={item} refresh={refresh} tasks={relatedWork}/>}
    {recent?.length === 0 && askAvailable && <p className="fm-meta">No recent Ask only chat matches this feature revision.</p>}
    {!!recent?.length && <details key={selection} className="space-y-2">
      <summary className="cursor-pointer font-medium">Continue a recent chat</summary>
      <p>Open an Estio chat for this feature revision. You can add the target to a reply after reading the conversation.</p>
      {recent.map(chat=><button type="button" key={chat.id} disabled={busy}
        className="block w-full rounded-lg bg-form-surface p-2 text-left disabled:opacity-50" onClick={()=>openChat?.(chat)}>
        <span className="block">{chat.title}</span>
        <span className="text-xs text-form-muted">Ask only · {new Date(chat.updated).toLocaleString()}</span>
      </button>)}
    </details>}
    <div className="flex flex-wrap gap-2">
      {askAvailable && <FormButton type="button" size="sm" variant="ghost" disabled={busy || occupied || stale}
        onClick={() => prepare("ask", item)}>Ask a question</FormButton>}
      <FormButton type="button" size="sm" disabled={busy || occupied || stale} onClick={() => prepare("review", item)}>
        {occupied ? "Finish the open draft first" : "Prepare review plan"}
      </FormButton>
      <FormButton type="button" size="sm" variant="ghost" onClick={dismiss}>Dismiss target</FormButton>
    </div>
  </section>;
}

// Keep the check separate from the composer selection. Revisiting a feature
// always reads its current advice. Closing it discards the cited revision.
function LibraryFeatureReview({item,refresh,tasks}:{
  item:LookupProduct; refresh:()=>void; tasks?:(item:LookupProduct)=>ReactNode;
}) {
  const [open,setOpen]=useState(false);
  const [source,setSource]=useState<{citation:OverviewCitation;opener:HTMLElement|null}>();
  return <>
    <FormButton type="button" size="sm" variant="link" aria-expanded={open} onClick={()=>{
      setSource(undefined);
      setOpen(value=>!value);
    }}>{open?"Hide decisions and work":"Check decisions and work"}</FormButton>
    {open && <div className="space-y-3 rounded-lg bg-form-surface p-3">
      <LookupOverview product={item} app="estio" refresh={refresh} askWork={tasks?.(item)}
        clearPreview={()=>setSource(undefined)}
        openCitation={citation=>setSource({citation,opener:document.activeElement instanceof HTMLElement ? document.activeElement : null})}/>
      <ThreadRecall app="estio" query="" productId={item.id} productRevision={item.revision}/>
      {source && <LookupHistory key={source.citation.recordId+":"+source.citation.revision}
        product={item} visit={{scope:source.citation.app,citation:source.citation}}
        refresh={refresh} close={()=>{
          setSource(undefined);
          source.opener?.focus();
        }}/>}
    </div>}
  </>;
}
