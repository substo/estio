import type { Architecture, Edge, MapEdition, SourceNode } from "./architecture-api";
import { sourceLinks } from "./architecture-links";

export type OutcomePath = {
  page: string | null;
  partial: boolean;
  steps: {file:string;link?:Edge[1];line?:number}[];
};

// Enumerate real App Router screens. A model cannot supply an href, concrete
// parameter, source filename, API URL or a route through a parallel slot.
const headingKey=(text:string)=>text.normalize("NFKC").toLowerCase().replace(/\s+(and|&)\s+/g," & ").trim().replace(/\s+/g," ");
function indexGraph(graph: Architecture) {
  const headings=new Map<string,string|null>();
  const pages = new Map<string,SourceNode | null>();
  for (const node of graph.nodes) {
    if (node.layer !== "Screen" || !node.file.startsWith("app/") || !node.file.endsWith("/page.tsx")) continue;
    const parts = node.file.split("/").slice(1,-1).filter(part=>!/^\([\w-]+\)$/.test(part));
    if (parts.some(part=>!/^(?:[-a-zA-Z0-9][\w-]*|\[[\w-]+\])$/.test(part))) continue;
    const page = "/" + parts.join("/");
    if(node.heading) {
      const key=headingKey(node.heading);
      headings.set(key,headings.has(key)?null:page);
    }
    pages.set(page,pages.has(page) ? null : node);
  }
  return {pages,headings,links:sourceLinks(graph)};
}
const indexes = new WeakMap<Architecture,ReturnType<typeof indexGraph>>();

// A page can host several features. Only associate the feature named by a
// unique heading, corroborated by the source screen or literal route. Never
// derive a product ID, permission or approved rule from a page.
export function featurePage(graph:Architecture,app:MapEdition|undefined,feature:string,pages:string[],screens:string[]){
  return featureScreen(graph,app,feature,pages,screens)?.path;
}

export function featureScreen(graph:Architecture,app:MapEdition|undefined,feature:string,pages:string[],screens:string[]){
  if(graph.app && graph.app!==app) return;
  const index=indexes.get(graph)??indexGraph(graph);
  indexes.set(graph,index);
  const name=headingKey(feature);
  const path=index.headings.get(name);
  if(!path || path.length>180 || path.includes("[") || path==="/") return;
  const node=index.pages.get(path);
  if(!node || (!pages.includes(path) && !screens.some(label=>headingKey(label)===name))) return;
  // Do not pick a primary identity from contradictory or multi-page evidence.
  if(pages.some(route=>route!==path) || screens.some(label=>headingKey(label)!==name)) return;
  const bindings=graph.entries.filter(e=>e.files.includes(node.file));
  if(bindings.length && !bindings.some(e=>e.app==="both" || e.app===app)) return;
  return {path,file:node.file};
}

// When a screen and an imported service both use the same tables, show a
// path via the service. Prefer the largest overlap over generic user lookups.
// This is a static dependency, never evidence of a particular function call.
function pagePath(node: SourceNode, sources: Map<string,SourceNode>) {
  const tables = new Set(node.edges.filter(([,kind])=>kind==="sql" || kind==="model").map(([to])=>to));
  if (!tables.size) return;
  let best: Edge[] | undefined, count=0;
  for (const edge of node.edges) {
    if (edge[1]!=="import") continue;
    const service = sources.get(edge[0]);
    if (!service || !["Server","Module"].includes(service.layer)) continue;
    const shared = service.edges.filter(([to,kind])=>tables.has(to) && (kind==="sql" || kind==="model"));
    if (shared.length>count) {best=[edge,shared[0]];count=shared.length;}
  }
  return best;
}

// Pass the owner-authorized project graph plus the outcome edition for pages
// outside the initial catalog. A scoped graph can only return its existing nodes.
export function resolveOutcomePaths(graph: Architecture, featureId: string | null, pages: string[], app?: MapEdition, headings:string[]=[]): OutcomePath[] {
  if (app && graph.app && graph.app!==app) return [];
  const scope=app ?? graph.app;
  const entry=graph.entries.find(e=>e.id===featureId);
  const allowed=(e:Architecture["entries"][number])=>!scope || e.app==="both" || e.app===scope;
  // Owner-confirmed page features have no static catalog entry. Resolve
  // their screen evidence with the same edition checks used before review.
  const ownerPage=featureId?.match(/^page-feature-(estio|substo|both)-[a-f0-9]{32}$/)?.[1];
  if (featureId!==null && (entry ? !allowed(entry) : !ownerPage || (ownerPage!=="both" && ownerPage!==scope))) return [];
  const index=indexes.get(graph) ?? indexGraph(graph);
  indexes.set(graph,index);
  const {links}=index;
  const paths:OutcomePath[]=[];
  function append(node:SourceNode,page:string|null) {
    const edges=(page && pagePath(node,links.sources)) || links.trail(node.file).flatMap(step=>step.via ? [step.via] : []);
    const steps:OutcomePath["steps"]=[];
    let current=node, partial=node.partial;
    for (const [file,link,line] of edges) {
      steps.push({file:current.file,link,line});
      current=links.sources.get(file)!;
      partial ||= current.partial;
    }
    steps.push({file:current.file});
    paths.push({page,partial,steps});
  }
  const named=headings.flatMap(name=>index.headings.get(headingKey(name))??[]);
  for (const page of new Set([...pages,...named])) {
    const node=index.pages.get(page);
    if (!node) continue;
    const bindings=graph.entries.filter(e=>e.files.includes(node.file));
    if (bindings.length && !bindings.some(allowed)) continue;
    // A parameterized page can supply source evidence, never a concrete link.
    append(node,page.includes("[") ? null : page);
  }
  const primary=entry && links.sources.get(entry.files[0]);
  if (primary && !paths.some(path=>path.steps[0].file===primary.file)) append(primary,null);
  return paths;
}
