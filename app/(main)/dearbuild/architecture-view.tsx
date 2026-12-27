"use client";

import { flushSync } from "react-dom";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, Boxes, Braces, Cable, Database, Monitor, Network, Server, Workflow } from "lucide-react";
import { FormButton, FormDialog } from "@/components/form";
import { architecture, layers, type Architecture, type Edge, type MapEdition, type SourceNode } from "@/lib/build/architecture-api";
import { resolveOutcomePaths } from "@/lib/build/outcome-architecture";
import type { FeatureOutcome } from "@/lib/build/thread-recall";
import { sourceLinks } from "@/lib/build/architecture-links";
import { useBuildRequests } from "./access-boundary";
import type { LookupProduct } from "./owner-lookup-read";

const icons = { Screen:Monitor, UI:Boxes, API:Cable, Server:Server, Module:Braces, Worker:Workflow, Data:Database };
const verbs = { type:"Type", import:"Import", lazy:"Load", fetch:"Request", model:"Prisma", sql:"SQL" };
const row = "flex min-h-11 w-full items-center gap-2 rounded-form-chip px-2 py-1.5 text-left text-sm hover:bg-form-soft focus-visible:outline-form-accent";
function compact(file:string) {
  const parts=file.replace(/\/(page\.tsx|route\.ts)$/, "").split("/");
  // Studio places route handlers under e.g. uploads/api. Keep the action
  // visible instead of repeating the API layer label for every handler.
  if (file.endsWith("/api/route.ts") && parts.length>2) parts.pop();
  return parts.at(-1)!.replace(/\.tsx?$/, "");
}

type Topic = Pick<FeatureOutcome, "featureId" | "pages" | "screens" | "topic" | "app">;

// Owner confirmations can change the visible roots without a new build.
const chartVersion=(data:Architecture)=>JSON.stringify([data.digest,data.entries.map(entry=>entry.id)]);

export function ArchitectureView({ app, product, products, topic }: {
  topic?: Topic;
  app?: MapEdition; product?: LookupProduct; products: LookupProduct[];
}) {
  const [open,setOpen] = useState(false);
  const [attempt,retry] = useState(0);
  const [data,setData] = useState<Architecture | "error">();
  const { denyAccess,isDenied } = useBuildRequests();
  const [checking,setChecking] = useState(false);
  const [changed,setChanged] = useState(false);
  const chart = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open || isDenied()) return;
    let generation = 0;
    let suspended = false;
    let digest: string | undefined;
    const params = new URLSearchParams({ view:"architecture" });
    if (app) params.set("app",app);
    async function read() {
      const current = ++generation;
      try {
        const response = await fetch("/api/build/owner-panels?" + params, {
          mode:"same-origin", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(15000),
        });
        // Even a superseded request can report loss of access.
        if (response.status === 401 || response.status === 403) return denyAccess();
        if (current !== generation || isDenied()) return;
        if (response.status !== 200) throw Error();
        const value = architecture.parse(await response.json());
        if (value.app !== (app ?? null)) throw Error();
        if (current !== generation || isDenied()) return;
        const version=chartVersion(value);
        setChanged(!!digest && digest !== version);
        digest = version;
        setData(value);
      } catch {
        if (current === generation && !isDenied()) setData("error");
      } finally {
        if (current === generation && !isDenied()) setChecking(false);
      }
    }
    function suspend() {
      if (suspended) return;
      suspended = true;
      generation++;
      const focus = document.activeElement;
      if (focus instanceof HTMLElement && chart.current?.contains(focus)) restore.current = focus;
      // Hide before the browser freezes a page for back/forward navigation.
      flushSync(() => setChecking(true));
    }
    function resume() {
      if (!suspended || document.hidden || isDenied()) return;
      suspended = false;
      void read();
    }
    function visibility() { if (document.hidden) suspend(); else resume(); }
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("pagehide",suspend);
    window.addEventListener("pageshow",resume);
    if (document.hidden) {
      suspended = true;
      setChecking(true);
    } else void read();
    return () => {
      generation++;
      document.removeEventListener("visibilitychange",visibility);
      window.removeEventListener("pagehide",suspend);
      window.removeEventListener("pageshow",resume);
      restore.current = null;
    };
  },[app,open,attempt,isDenied,denyAccess]);

  useLayoutEffect(() => {
    if (checking || !restore.current) return;
    const previous = restore.current;
    restore.current = null;
    if (document.activeElement === document.body && chart.current?.contains(previous)) previous.focus();
  },[checking]);

  return <FormDialog wide title={topic ? "Pages & backend" : "App architecture"} open={open} onOpenChange={next => { setOpen(next); setData(undefined); setChecking(false); }}
    description={topic ? "Static project paths · " + topic.topic : app ? "Sources reachable from " + (app === "estio" ? "Estio" : "Substo") + " and shared features." : "Both editions · Web app and Build workers"}
    trigger={<FormButton size="sm" icon={<Network aria-hidden="true" />}>{topic ? "Pages & backend" : "App architecture"}</FormButton>}>
    {checking ? <p role="status">Checking access to source links…</p> : !data ? <p role="status">Loading source links…</p> : data === "error" ?
      <div role="alert">Source links are unavailable. <FormButton size="sm" onClick={() => {setData(undefined); retry(n => n+1);}}>Try again</FormButton></div> : null}
    {data && data !== "error" && <div ref={chart} hidden={checking}>
      {changed && <p role="status">Source links changed while you were away. The chart has reset.</p>}
      <Explorer key={chartVersion(data)} data={data} product={product} products={products} topic={topic}/>
    </div>}
  </FormDialog>;
}

function Explorer({ data,product,products,topic }: { data:Architecture; topic?:Topic; product?:LookupProduct; products:LookupProduct[] }) {
  const graph = useMemo(() => sourceLinks(data),[data]);
  // The graph supplies every actual link. A page name in an AI summary
  // cannot directly become a browser destination.
  const paths = useMemo(() => topic ? resolveOutcomePaths(data,topic.featureId,topic.pages,
    topic.app === "project" ? undefined : topic.app,topic.screens) : [], [data,topic]);
  const entries = data.entries.map(e => ({...e, name:products.find(p => p.kind === "feature" && p.id === e.id && p.app === e.app)?.name ?? e.name}));
  const [id,choose] = useState(entries.find(e => e.id === product?.id)?.id ?? "");
  const entry = entries.find(e => e.id === id);
  const [path,setPath] = useState<string[]>([]);
  const [query,search] = useState("");
  const [layer,filter] = useState("");
  const [area,group] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const focus = path.at(-1) ?? entry?.files[0];
  const source = focus ? graph.sources.get(focus) : undefined;
  const browsing = !!query.trim() || !!layer;
  const results = browsing ? data.nodes.filter(n => (!layer || layer === n.layer) && n.file.toLowerCase().includes(query.trim().toLowerCase())) : [];
  const focusTitle = useRef(false);
  useLayoutEffect(() => {
    // Move focus when navigation commits, before the next search can start.
    if (!focusTitle.current) return;
    focusTitle.current = false;
    title.current?.focus();
  }, [path]);
  function change(next:string,files:string[]=[]) {
    focusTitle.current = true;
    choose(next); setPath([...files]); search(""); filter(""); group("");
  }
  function follow(file:string) {
    if (file !== focus) change(id,[...path,file]);
    else change(id,path);
  }
  const matches = entries.filter(e => !layer && (!area || e.area === area) && e.name.toLowerCase().includes(query.trim().toLowerCase()));
  const impacted = useMemo(() => source && graph.linkedFeatures(source.file), [graph,source]);
  const trail = source && graph.trail(source.file);
  if (topic && !path.length && !id && !browsing && !area) {
    return <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
      <h3 ref={title} tabIndex={-1} className="font-semibold">{topic.topic}</h3>
      {!paths.length && <p>No matching source path in this build.</p>}
      {paths.map(({page,steps,partial},i) => <section key={i} className="space-y-2">
        {page && /^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(page) &&
          <a className="inline-block py-1 font-medium text-form-accent underline" target="_blank" rel="noopener noreferrer" href={page}>Open {page} ↗</a>}
        <SourceSteps label={"Source path "+(i+1)} steps={steps} current="" follow={follow}/>
        {partial && <p className="text-xs text-form-muted">The source path is incomplete.</p>}
      </section>)}
      <p className="text-xs text-form-muted">Build scan {data.digest.slice(0,8)} · Static links can miss dynamic calls. They do not prove runtime behavior.</p>
    </div>;
  }
  return <div className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
      <input type="search" aria-label="Find a feature or file" className="fm-field min-w-0" placeholder="Find a feature or file" value={query} onChange={e => {search(e.target.value);group("");}}/>
      <select aria-label="Source layer" className="fm-field" value={layer} onChange={e => {filter(e.target.value);group("");}}>
        <option value="">All layers</option>
        {layers.map(l => <option key={l}>{l}</option>)}
      </select>
    </div>
    {(browsing || entry || path.length > 0 || area) && <div className="flex flex-wrap gap-2">
      <FormButton size="sm" variant="secondary" onClick={() => change("")}>{topic ? "Back to pages" : "All features"}</FormButton>
      {!!path.length && !browsing && <FormButton size="sm" variant="ghost" icon={<ArrowLeft/>} onClick={() => change(id,path.slice(0,-1))}>Back</FormButton>}
    </div>}
    <h3 ref={title} tabIndex={-1} className="text-base font-semibold">{browsing ? "Search results" : source && path.length ? compact(source.file) : entry?.name ?? (area || "System overview")}</h3>
    {!browsing && !source && !entry && !area && <>
      {product && !entries.some(e => e.id === product.id) && <p>{product.id.startsWith("page-feature-")
        ? "This build cannot verify a unique page for "+product.name+". Check the page and heading before using this link."
        : "No source entry for "+product.name+"."}</p>}
      <SystemLayers data={data} select={filter}/>
      <h4 className="font-medium">Product areas</h4>
      <div className="grid grid-cols-2 gap-2">
        {[...new Set(entries.map(e => e.area))].map(a => <button key={a} className="flex min-h-16 items-center justify-between rounded-form-field border border-form-line bg-form-soft px-3 text-left" onClick={() => group(a)}>
          <span><strong className="block">{a}</strong>{entries.filter(e => e.area === a).length} features</span><ArrowRight className="size-4"/>
        </button>)}
      </div>
      <p className="text-form-muted">{data.nodes.length.toLocaleString()} source and data nodes. Feature names come from Product and the source catalog.</p>
    </>}
    {(!entry && !source || browsing) && <div>
      {!layer && (area || browsing) && matches.map(e => <button className={row} key={e.id} onClick={() => change(e.id)}>
        <Network className="size-4 shrink-0 text-form-accent"/><span className="flex-1">{e.name}</span>
        <span className="text-xs capitalize text-form-muted">{e.app === "both" ? "Shared" : e.app}</span>
      </button>)}
      {browsing && <div role="status" className="text-form-muted">{results.length === 1 ? "1 file or data node" : results.length + " files and data nodes"}</div>}
      {browsing && <SourceRows key={layer+":"+query} nodes={results} follow={follow}/>}
    </div>}
    {!browsing && entry && !source && <p>The source entry is missing in this build.</p>}
    {!browsing && source && trail && <>
      <section aria-label="Source path" className="rounded-form-block border border-form-line bg-form-soft p-3">
        <p className="mb-2 text-xs font-medium text-form-muted">{trail.length > 1 ? "One source path · Select a node to explore" : "Selected node"}</p>
        <ol className="flex flex-col items-stretch sm:flex-row">
          {trail.map(({source:n,via}) => {
            const Icon = icons[n.layer];
            return <li key={n.file} className="flex min-w-0 flex-1 flex-col sm:flex-row">
              {via && <span className="flex shrink-0 items-center justify-center px-0.5 text-form-muted">
                <ArrowDown className="size-4 sm:hidden"/><ArrowRight className="hidden size-4 sm:block"/>
                <span className="sr-only">{verbs[via[1]]} line {via[2]}</span>
              </span>}
              <button title={n.file} aria-current={n.file === focus ? "true" : undefined} onClick={() => follow(n.file)}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-form-field border border-form-line bg-form-surface p-2 text-left aria-[current=true]:border-form-accent aria-[current=true]:bg-form-tile-blue sm:flex-col sm:items-start">
                <span className="flex items-center gap-1 text-xs text-form-muted"><Icon className="size-4 shrink-0 text-form-accent"/>{n.layer}</span>
                <span className="text-xs font-medium">{compact(n.file)}</span>
              </button>
            </li>;
          })}
        </ol>
      </section>
      <code className="block text-xs">{source.file}</code>
      {source.partial && <p>{source.layer === "Data"
        ? "The schema defines this model. The scan found no direct use in application code."
        : "Some dynamic calls or imports could not be resolved."}</p>}
      {!path.length && entry && entry.files.slice(1).map(f => <button key={f} className={row} onClick={() => follow(f)}>Catalog reference · {f}</button>)}
      <Destinations key={JSON.stringify([id,source.file,!path.length])} graph={graph}
        starts={!path.length && entry ? entry.files : [source.file]} current={source.file} follow={follow}/>
      <div key={source.file} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Links title="Uses" graph={graph} edges={source.edges} follow={follow}/>
        <Links title="Used by" graph={graph} edges={graph.consumers.get(source.file) ?? []} follow={follow}/>
      </div>
      {!!impacted?.length && <details key={"linked:"+source.file}>
        <summary className="cursor-pointer py-2 font-medium">Linked features ({impacted.length})</summary>
        <p className="text-form-muted">Open a path to see how a feature reaches this source. Each line points to the next file.</p>
        {impacted.map(connection => <LinkedFeature key={connection.entry.id} connection={connection}
          name={entries.find(e => e.id === connection.entry.id)!.name} follow={follow} open={() => change(connection.entry.id)}/>)}
      </details>}
    </>}
    <p className="border-t border-form-line pt-2 text-xs text-form-muted">Build scan {data.digest.slice(0,8)} · Static links can miss dynamic calls. They do not prove runtime behavior.</p>
  </div>;
}

type Connection = ReturnType<ReturnType<typeof sourceLinks>["linkedFeatures"]>[number];

function SourceSteps({label, steps, current, follow}: {
  label: string; steps: Connection["steps"]; current: string; follow: (file: string) => void;
}) {
  return <ol aria-label={label} className="space-y-1 rounded-form-block bg-form-soft p-2">
    {steps.map(({file,link,line}) => {
      const content = <>
        <code className="text-xs">{file}</code>
        {link && <span className="flex items-center gap-1 text-xs text-form-muted">
          <ArrowDown aria-hidden="true" className="size-3"/>{verbs[link]} · line {line}
        </span>}
      </>;
      return <li key={file}>
        {file === current ? <div className="rounded-form-field bg-form-tile-blue p-2" aria-current="true">{content}</div> :
          <button type="button" className="flex min-h-11 w-full flex-col items-start gap-1 rounded-form-field p-2 text-left hover:bg-form-surface focus-visible:outline-form-accent" onClick={() => follow(file)}>{content}</button>}
      </li>;
    })}
  </ol>;
}

type DestinationProps = {
  graph: ReturnType<typeof sourceLinks>; starts: string[]; current: string; follow: (file: string) => void;
};

function Destinations(props: DestinationProps) {
  const [expanded, expand] = useState(false);
  return <details onToggle={e => expand(e.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer py-3 font-medium">API routes and data</summary>
    {expanded && <DestinationList {...props}/>}
  </details>;
}

function DestinationList({graph, starts, current, follow}: DestinationProps) {
  const [primary, setPrimary] = useState(false);
  const [layer, setLayer] = useState("");
  const {destinations, partial, pathTo} = useMemo(() => graph.downstream(primary ? [current] : starts),[graph,starts,current,primary]);
  const [query, search] = useState("");
  const [limit, setLimit] = useState(8);
  const [target, select] = useState("");
  const results = destinations.filter(n => n.file !== current);
  const routes = results.filter(n => n.layer === "API").length;
  const matches = results.filter(n => (!layer || layer === n.layer) && n.file.toLowerCase().includes(query.trim().toLowerCase()));
  function resetResults() { setLimit(8); select(""); }
  const steps = useMemo(() => target ? pathTo(target) : [],[pathTo,target]);
  return <section aria-label="Reachable destinations" className="space-y-2 pb-2">
    {starts.length > 1 && <label className="flex min-h-11 cursor-pointer items-center gap-2">
      <input type="checkbox" checked={primary} onChange={e => {setPrimary(e.target.checked); resetResults();}}/>
      Main implementation only
    </label>}
    <p className="text-form-muted">{results.length ? <>{routes} API {routes === 1 ? "route" : "routes"} · {results.length-routes} data {results.length-routes === 1 ? "reference" : "references"}</> :
      "No API route or data reference found."} {starts.length > 1 && !primary && "Includes paths from the catalog reference."}</p>
    {partial && <p className="text-xs text-form-muted">Some links along these paths could not be resolved.</p>}
    {!!results.length && <>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
        <input className="fm-field min-w-0" aria-label="Filter destinations" placeholder="Route or table" value={query}
          onChange={e => {search(e.target.value); resetResults();}}/>
        <select className="fm-field" aria-label="Destination layer" value={layer} onChange={e => {setLayer(e.target.value); resetResults();}}>
          <option value="">All</option><option value="API">API</option><option value="Data">Data</option>
        </select>
      </div>
      {!matches.length && <p role="status">No matching route or data reference.</p>}
      {matches.slice(0,limit).map(({file,layer}) => <div key={file} className="border-b border-form-line">
        <button type="button" aria-expanded={file === target} className={row} onClick={() => select(file === target ? "" : file)}>
          <span className="min-w-0 flex-1"><span className="block text-xs text-form-muted">{layer} · {file === target ? "Hide path" : "Show path"}</span>
            <code className="text-xs">{file}</code></span><ArrowDown aria-hidden="true" className={"size-4 shrink-0 " + (file === target ? "rotate-180" : "")}/>
        </button>
        {target === file && <SourceSteps label={"Path to " + file} steps={steps} current={current} follow={follow}/>}
      </div>)}
      {matches.length > limit && <FormButton size="sm" variant="ghost" onClick={() => setLimit(limit+20)}>Show more destinations ({matches.length-limit})</FormButton>}
    </>}
  </section>;
}

function LinkedFeature({connection, name, follow, open}: {
  connection: Connection; name: string; follow: (file: string) => void; open: () => void;
}) {
  const {entry, steps} = connection;
  const [expanded, setExpanded] = useState(false);
  const edition = entry.app === "both" ? "Shared" : entry.app;
  return <div className="border-b border-form-line py-1">
    <button className={row} onClick={open}>
      <span className="flex-1 font-medium">{name}</span>
      <span className="text-xs capitalize text-form-muted">{edition}</span>
      <ArrowRight aria-hidden="true" className="size-4"/>
    </button>
    {steps.length === 1 ? <p className="px-2 pb-2 text-xs text-form-muted">This source is a feature entry.</p> :
      <details className="px-2" onToggle={e => setExpanded(e.currentTarget.open)}>
        <summary className="min-h-11 cursor-pointer py-3 text-form-accent">
          {expanded ? "Hide path" : "Show path"}<span className="sr-only"> from {name} ({edition})</span> · {steps.length - 1} {steps.length === 2 ? "link" : "links"}
        </summary>
        {expanded && <SourceSteps label={"Path from " + name} steps={steps} current={steps[steps.length-1].file} follow={follow}/>}
      </details>}
  </div>;
}

function Links({title,graph,edges,follow}:{title:string;graph:ReturnType<typeof sourceLinks>;edges:Edge[];follow:(file:string)=>void}) {
  return <section className="min-w-0" aria-label={title}>
    <h4 className="font-medium">{title} · {edges.length}</h4>
    {!edges.length && <p className="text-form-muted">No direct links found.</p>}
    <SourceRows nodes={edges.map(([file])=>graph.sources.get(file)!)} edges={edges} follow={follow}/>
  </section>;
}

function SourceRows({nodes,edges,follow}:{nodes:SourceNode[];edges?:Edge[];follow:(file:string)=>void}) {
  const [limit,more] = useState(8);
  return <>{nodes.slice(0,limit).map(({file,layer,partial},i) => {
    const edge = edges?.[i];
    return <button key={file+":"+i} className={row} onClick={() => follow(file)}>
      <span className="min-w-0 flex-1"><span className="block text-xs text-form-muted">{layer}{layer === "Data" && partial && " · Schema only"}{edge && " · "+verbs[edge[1]]+" · line "+edge[2]}</span>
        <span className="block font-mono text-xs">{file}</span></span><ArrowRight className="size-3 shrink-0"/>
    </button>;
  })}
  {limit < nodes.length && <FormButton variant="ghost" size="sm" onClick={() => more(limit+20)}>Show more ({nodes.length-limit})</FormButton>}</>;
}

function SystemLayers({data,select}:{data:Architecture;select:(layer:string)=>void}) {
  const count = (layer:SourceNode["layer"]) => data.nodes.filter(n=>n.layer===layer).length;
  const requests = data.nodes.filter(n=>n.layer==="UI").reduce((total,n)=>total+n.edges.filter(e=>e[1]==="fetch").length,0);
  const screens = count("Screen");
  const services = count("Server");
  return <section aria-label="System layers" className="space-y-2 rounded-form-block border border-form-line bg-form-soft p-3">
    <div className="flex items-center gap-1">
      {([["UI","Front end","UI files"],["API","Back end","API routes"],["Data","Data","references"]] as const).map(([layer,name,unit],i)=>{
        const Icon = icons[layer];
        return <div key={layer} className="flex min-w-0 flex-1 items-center gap-1">
          {i>0 && <ArrowRight aria-hidden="true" className="size-3 shrink-0 text-form-muted"/>}
          <button onClick={()=>select(layer)} className="flex min-h-28 min-w-0 flex-1 flex-col items-center justify-center rounded-form-field border border-form-line bg-form-surface px-1 text-center hover:border-form-accent">
            <Icon className="mb-1 size-4 text-form-accent"/>
            <span className="text-xs font-medium">{name}</span>
            <strong className="text-base">{count(layer)}</strong>
            <span className="text-xs text-form-muted">{unit}</span>
          </button>
        </div>;
      })}
    </div>
    <p className="text-xs text-form-muted">{requests} direct UI links to API routes. Screens can also use server code directly.</p>
    <div className="flex flex-wrap gap-1">
      <FormButton size="sm" variant="ghost" onClick={()=>select("Screen")}>{screens} screens</FormButton>
      <FormButton size="sm" variant="ghost" onClick={()=>select("Server")}>{services} server files</FormButton>
      <FormButton size="sm" variant="ghost" onClick={()=>select("Worker")}>{count("Worker")} worker files</FormButton>
    </div>
  </section>;
}
