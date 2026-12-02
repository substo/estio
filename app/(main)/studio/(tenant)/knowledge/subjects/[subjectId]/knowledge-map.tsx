"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { KnowledgeFeatureArea } from "@/lib/studio/knowledge-feature-cards";
import type { FeatureCardCitation, KnowledgeFeatureCard } from "@/lib/studio/knowledge-feature-card-policy";
import { shortSha } from "@/lib/studio/knowledge-code-policy";
import { buildAllFeatureCardsAction, buildFeatureCardAction, cancelFeatureCardsAction, reviewFeatureCardAction } from "./feature-card-actions";

const labels = { not_built: "Not built", building: "Building", ready_for_review: "Ready for review", verified: "Verified", stale: "Stale" } as const;
const tabs = ["Overview", "How it works", "Implementation", "Decisions & your words", "History", "Open items"] as const;
type Tab = typeof tabs[number];

export function KnowledgeMap({ locationId, subjectId, areas, hasLocalProject, canEdit }: { locationId: string; subjectId: string; areas: KnowledgeFeatureArea[]; hasLocalProject: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [selected, setSelected] = useState(areas[0]?.id ?? "");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const area = areas.find(item => item.id === selected) ?? areas[0];
  const remaining = areas.filter(item => item.status === "not_built" || item.status === "stale");
  const active = areas.filter(item => item.status === "building").length;

  async function build(areaId: string) {
    setPending(true); setMessage("");
    const result = await buildFeatureCardAction(locationId, areaId, crypto.randomUUID());
    setMessage(result.ok ? "Card queued on your paired Mac." : result.error); setPending(false); router.refresh();
  }
  async function buildAll() {
    setPending(true); setMessage("");
    const result = await buildAllFeatureCardsAction(locationId, remaining.map(item => item.id), crypto.randomUUID());
    setMessage(result.ok ? `${result.data.queued} cards queued. They run one at a time.` : result.error); setPending(false); router.refresh();
  }
  async function cancel() {
    setPending(true); const result = await cancelFeatureCardsAction(locationId, subjectId);
    setMessage(result.ok ? `${result.data.cancelled} queued cards cancelled. A card already running will finish.` : result.error); setPending(false); router.refresh();
  }

  if (!hasLocalProject) return null;
  if (!areas.length) return <section aria-labelledby="knowledge-map-heading" className="space-y-2 rounded-xl border border-dashed bg-card p-5">
    <h2 id="knowledge-map-heading" className="text-lg font-semibold">Knowledge map</h2>
    <p className="text-sm text-muted-foreground">Run Code and commits once to group this project into product areas, pages and features. Building the map is deterministic and uses no AI.</p>
    <Button asChild variant="outline" className="min-h-11"><a href={`/studio/knowledge/subjects/${subjectId}/sources`}>Open Local project source</a></Button>
  </section>;
  return <section aria-labelledby="knowledge-map-heading" className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1"><h2 id="knowledge-map-heading" className="text-lg font-semibold">Knowledge map</h2>
        <p className="text-sm text-muted-foreground">Product areas from the current code map. Build a grounded card for the area you need.</p></div>
      {canEdit ? <div className="flex flex-wrap gap-2">
        {active ? <Button variant="outline" className="min-h-11" disabled={pending} onClick={() => void cancel()}>Cancel remaining</Button> : null}
        <Button className="min-h-11" disabled={pending || !remaining.length} onClick={() => void buildAll()}>Build all{remaining.length ? ` (${remaining.length})` : ""}</Button>
      </div> : null}
    </header>
    {(remaining.length || active) ? <p className="text-xs text-muted-foreground">{active ? `${active} building · ` : ""}{remaining.length} remaining · about {Math.max(1, remaining.length * 2)} min on this Mac</p> : null}
    {message ? <p role="status" className="text-sm text-muted-foreground">{message}</p> : null}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {areas.map(item => <article key={item.id} className={`min-w-0 rounded-lg border p-3 ${item.id === area?.id ? "border-primary/60 bg-muted/30" : ""}`}>
        <button type="button" className="w-full rounded-sm text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setSelected(item.id)}>
          <span className="block break-words font-medium">{item.name}</span>
          <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Badge variant={item.status === "stale" ? "destructive" : "secondary"}>{labels[item.status]}</Badge>{item.featureCount} pages/features</span>
        </button>
        {canEdit && item.status !== "building" ? <Button size="sm" variant="outline" className="mt-3 min-h-10" disabled={pending} onClick={() => void build(item.id)}>
          {item.status === "stale" || item.status === "verified" || item.status === "ready_for_review" ? "Rebuild" : "Build card"}
        </Button> : null}
      </article>)}
    </div>
    {area ? <><details className="rounded-lg border p-3"><summary className="cursor-pointer font-medium">Pages and features ({area.routes.length})</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><RouteGroup title="Pages" routes={area.routes.filter(route => route.kind === "page")} /><RouteGroup title="API features" routes={area.routes.filter(route => route.kind === "api")} /></div>
    </details><FeatureCardView key={`${area.id}:${area.status}`} locationId={locationId} area={area} canEdit={canEdit} /></> : null}
  </section>;
}

function RouteGroup({ title, routes }: { title: string; routes: KnowledgeFeatureArea["routes"] }) {
  return <section><h3 className="text-sm font-medium">{title}</h3>{routes.length ? <ul className="mt-1 space-y-1">{routes.map(route => <li key={route.key} className="min-w-0 text-xs"><span className="block break-words">{route.title || route.route}</span><span className="block break-all font-mono text-muted-foreground">{route.route}</span></li>)}</ul> : <p className="mt-1 text-xs text-muted-foreground">None in this area.</p>}</section>;
}

function Citation({ citation }: { citation: FeatureCardCitation }) {
  if (citation.type === "conversation") return <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">conversation {citation.recordId.slice(0,8)} · {citation.timestamp.slice(0,10)}</span>;
  const text = `${citation.path}:${citation.line}`;
  return <button type="button" title="Copy file citation" className="max-w-full rounded bg-muted px-1.5 py-0.5 text-left font-mono text-[11px] [overflow-wrap:anywhere] hover:bg-muted/70" onClick={() => void navigator.clipboard?.writeText(text)}>{text}</button>;
}
function Citations({ items }: { items: FeatureCardCitation[] }) { return <span className="flex flex-wrap gap-1">{items.map((item, index) => <Citation key={`${item.type}:${index}:${"path" in item ? item.path : item.recordId}`} citation={item} />)}</span>; }

export function FeatureCardView({ locationId, area, canEdit }: { locationId: string; area: KnowledgeFeatureArea; canEdit: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("Overview");
  const [editing, setEditing] = useState(false);
  const source = area.proposal ?? area.card;
  const [draft, setDraft] = useState<KnowledgeFeatureCard | null>(source);
  const [pending, setPending] = useState(false); const [message, setMessage] = useState("");
  const verified = area.status === "verified" ? `Verified at ${shortSha(area.commit)}` : area.status === "stale" ? "Stale: code changed" : labels[area.status];
  const changed = useMemo(() => Boolean(area.proposal && area.card && JSON.stringify(area.proposal) !== JSON.stringify(area.card)), [area]);
  async function decide(action: "keep" | "skip") {
    setPending(true); setMessage("");
    const result = await reviewFeatureCardAction(locationId, { requestId: crypto.randomUUID(), areaId: area.id, action, ...(action === "keep" && draft ? { card: draft } : {}) });
    setMessage(result.ok ? action === "keep" ? "Card kept in this subject." : "Proposal skipped." : result.error); setPending(false); if (result.ok) { setEditing(false); router.refresh(); }
  }
  if (!source || !draft) return <div className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">Build this area to create a cited card from the current code and its linked coding exchanges.</div>;
  const updateCited = (section: "howItWorks" | "decisions" | "openItems", index: number, text: string) => setDraft(current => current && ({ ...current, [section]: current[section].map((item, i) => i === index ? { ...item, text } : item) }));
  return <div className="space-y-4 border-t pt-4">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-semibold">{area.name}</h3><Badge variant={area.status === "stale" ? "destructive" : "outline"}>{verified}</Badge>{changed ? <Badge variant="secondary">Changed sections</Badge> : null}</div>
      <p className="text-xs text-muted-foreground">{area.model ? `Built by ${area.model}` : "Waiting for a model"}</p></div>
      {canEdit && area.proposal ? <div className="flex flex-wrap gap-2"><Button className="min-h-11" disabled={pending} onClick={() => void decide("keep")}>Keep</Button><Button variant="outline" className="min-h-11" disabled={pending} onClick={() => setEditing(value => !value)}>{editing ? "Stop editing" : "Edit"}</Button><Button variant="ghost" className="min-h-11" disabled={pending} onClick={() => void decide("skip")}>Skip</Button></div> : null}
    </header>
    {message ? <p role="status" className="text-sm text-muted-foreground">{message}</p> : null}
    <nav className="flex gap-1 overflow-x-auto pb-1" aria-label="Feature card sections">{tabs.map(item => <Button key={item} size="sm" className="min-h-10 shrink-0" variant={tab === item ? "secondary" : "ghost"} aria-pressed={tab === item} onClick={() => setTab(item)}>{item}</Button>)}</nav>
    {tab === "Overview" ? <section className="space-y-4"><FieldHelp title="Headline" help="Used in Knowledge lists and public page titles." />
      {editing ? <Input value={draft.headline.text} maxLength={140} onChange={event => setDraft({ ...draft, headline: { ...draft.headline, text: event.target.value } })} /> : <h4 className="text-xl font-semibold">{draft.headline.text}</h4>}<Citations items={draft.headline.citations} />
      <FieldHelp title="Summary" help="Used as the short explanation agents and readers see first." />
      {editing ? <Textarea value={draft.summary.text} maxLength={900} onChange={event => setDraft({ ...draft, summary: { ...draft.summary, text: event.target.value } })} /> : <p className="leading-relaxed">{draft.summary.text}</p>}<Citations items={draft.summary.citations} />
    </section> : null}
    {tab === "How it works" ? <CardList help="The current user flow, used as grounded working context." items={draft.howItWorks} editing={editing} update={(i,v) => updateCited("howItWorks",i,v)} /> : null}
    {tab === "Implementation" ? <section className="space-y-4"><FieldHelp title="Implementation" help="Key files, models and jobs for maintainers and coding agents." />
      {draft.implementation.files.map((item,index) => <div key={`${item.path}:${index}`} className="rounded-lg border p-3"><div className="font-mono text-xs [overflow-wrap:anywhere]">{item.path}:{item.line}</div>{editing ? <Textarea className="mt-2" value={item.description} onChange={event => setDraft({ ...draft, implementation: { ...draft.implementation, files: draft.implementation.files.map((f,i) => i === index ? { ...f, description: event.target.value } : f) } })} /> : <p className="mt-1 text-sm">{item.description}</p>}<Citations items={item.citations} /></div>)}
      <CardList help="Data models used by this area." items={draft.implementation.dataModels} editing={editing} update={(i,v) => setDraft({ ...draft, implementation: { ...draft.implementation, dataModels: draft.implementation.dataModels.map((x,n) => n === i ? { ...x,text:v } : x) } })} />
      <CardList help="Background and companion jobs used by this area." items={draft.implementation.jobs} editing={editing} update={(i,v) => setDraft({ ...draft, implementation: { ...draft.implementation, jobs: draft.implementation.jobs.map((x,n) => n === i ? { ...x,text:v } : x) } })} />
    </section> : null}
    {tab === "Decisions & your words" ? <section className="space-y-5"><CardList help="Why the product works this way, from linked coding exchanges." items={draft.decisions} editing={editing} update={(i,v) => updateCited("decisions",i,v)} />
      <FieldHelp title="Your words" help="Verbatim owner language; assistant and sub-agent briefs are never attributed to you." />{draft.ownerQuotes.length ? draft.ownerQuotes.map((item,index) => <blockquote key={index} className="border-l-2 pl-3">{editing ? <Textarea value={item.quote} onChange={event => setDraft({ ...draft, ownerQuotes: draft.ownerQuotes.map((x,n) => n === index ? { ...x, quote:event.target.value } : x) })} /> : `“${item.quote}”`}<Citations items={item.citations} /></blockquote>) : <p className="text-sm text-muted-foreground">No linked owner wording.</p>}
    </section> : null}
    {tab === "History" ? <section className="space-y-3"><FieldHelp title="History" help="Dated changes live here so the current-state sections stay current." />{draft.history.map((item,index) => <div key={`${item.date}:${index}`} className="rounded-lg border p-3"><span className="text-xs text-muted-foreground">{item.date}</span>{editing ? <Textarea className="mt-2" value={item.text} onChange={event => setDraft({ ...draft, history: draft.history.map((x,n) => n === index ? { ...x,text:event.target.value } : x) })} /> : <p>{item.text}</p>}<Citations items={item.citations} /></div>)}</section> : null}
    {tab === "Open items" ? <CardList help="Only current gaps or unresolved decisions; agents use these to avoid presenting unfinished work as complete." items={draft.openItems} editing={editing} update={(i,v) => updateCited("openItems",i,v)} /> : null}
  </div>;
}

function FieldHelp({ title, help }: { title: string; help: string }) { return <div><h4 className="font-medium">{title}</h4><p className="text-xs text-muted-foreground">{help}</p></div>; }
function CardList({ help, items, editing, update }: { help: string; items: Array<{ text: string; citations: FeatureCardCitation[] }>; editing: boolean; update: (index:number,text:string)=>void }) {
  return <section className="space-y-3"><FieldHelp title="Section" help={help} />{items.length ? <ol className="space-y-3">{items.map((item,index) => <li key={index} className="rounded-lg border p-3"><span className="mr-2 text-xs text-muted-foreground">{index+1}</span>{editing ? <Textarea className="mt-1" value={item.text} onChange={event => update(index,event.target.value)} /> : <span>{item.text}</span>}<div className="mt-2"><Citations items={item.citations} /></div></li>)}</ol> : <p className="text-sm text-muted-foreground">Nothing recorded in this section.</p>}</section>;
}
