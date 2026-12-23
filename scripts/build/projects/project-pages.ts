import {label} from "../../../lib/build/experience";

const extension=/\.(?:tsx?|jsx?)$/;
const parameter=/^\[(?:\.\.\.)?[\w-]+\]$/;
const optional=/^\[\[\.\.\.[\w-]+\]\]$/;

// Propose routes from conventional names only. Do not load the project's
// configuration, parse source code, follow links or treat a pattern as a URL.
function candidate(path:string,app:boolean) {
  if(!extension.test(path) || path.endsWith(".d.ts")) return;
  const parts=path.replace(extension,"").split("/");
  if(app) {
    if(parts.pop()!=="page" || parts.some(p=>/^[_@]|^\(\.{1,3}\)/.test(p))) return;
  } else {
    if(parts[0]==="api" || (parts.length===1 && ["_app","_document","_error","404","500"].includes(parts[0]))) return;
    if(parts.at(-1)==="index") parts.pop();
  }
  const segments=app ? parts.filter(p=>!/^\([\w.-]+\)$/.test(p)) : parts;
  if(path.length>300 || segments.some(p=>!(/^[\w-][\w.-]*$/.test(p) || parameter.test(p) || optional.test(p))))
    return null;
  const route="/"+segments.join("/");
  const leaf=segments.at(-1);
  const name=leaf ? (optional.test(leaf) ? "All" : label(leaf) || leaf) : "Home";
  return {route,name};
}

export type RouteIssue="duplicate"|"repeatedParameter"|"restPosition"|"parentOverlap"|"restConflict"|"parameterConflict";

// Two routes can conflict before their last segment. Collect all siblings
// before reporting a conflict so the result does not depend on Git order.
function routeProblems(pages:Map<string,string>,duplicates:Set<string>) {
  const issues:Record<string,RouteIssue>={};
  const slots=new Map<string,{segment:string;routes:string[];conflict:boolean}>();
  for(const route of duplicates) issues[route]="duplicate";
  for(const route of pages.keys()) {
    const names=new Set<string>();
    const parts=route.slice(1).split("/");
    let parent="";
    for(const [index,segment] of parts.entries()) {
      if(segment.startsWith("[")) {
        const name=segment.replace(/\W/g,"");
        if(names.has(name)) issues[route]="repeatedParameter";
        names.add(name);

        const rest=segment.includes("...");
        if(rest && index!==parts.length-1) {
          issues[route]="restPosition";
          break;
        }
        if(optional.test(segment) && pages.has(parent || "/")) {
          issues[parent || "/"]=issues[route]="parentOverlap";
        }
        const key=parent+(rest?"/[...]":"/[]");
        const slot=slots.get(key);
        if(!slot) slots.set(key,{segment,routes:[route],conflict:false});
        else {
          slot.routes.push(route);
          if(slot.segment!==segment) slot.conflict=true;
        }
      }
      parent+="/"+segment;
    }
  }
  for(const slot of slots.values()) {
    if(!slot.conflict) continue;
    const reason=slot.segment.includes("...") ? "restConflict" : "parameterConflict";
    for(const route of slot.routes) issues[route]=reason;
  }
  return issues;
}

export function projectPages(tree:string) {
  const paths:string[]=[];
  let rootApp=false,rootPages=false;
  for(const entry of tree.split("\0")) {
    const path=entry.slice(entry.indexOf("\t")+1);
    if(path.startsWith("app/")) rootApp=true;
    if(path.startsWith("pages/")) rootPages=true;
    if(/^100(?:644|755) blob [0-9a-f]{40}\t/.test(entry)) paths.push(path);
  }
  const pages=new Map<string,string>();
  const duplicates=new Set<string>();
  let partial=false;
  for(const path of paths) {
    const match=/^(src\/)?(app|pages)\/([\s\S]+)$/.exec(path);
    if(!match) continue;
    const app=match[2]==="app";
    if(match[1] && (app ? rootApp : rootPages)) continue;
    const page=candidate(match[3],app);
    if(page===null) partial=true;
    if(!page) continue;
    if(pages.has(page.route)) duplicates.add(page.route);
    pages.set(page.route,page.name);
    if(pages.size>500) throw Error("Review a smaller inventory");
  }
  const coverage:"empty"|"partial"|"recognized"|"unrecognized"=
    !tree ? "empty" : partial ? "partial" : pages.size ? "recognized" : "unrecognized";
  const issues=routeProblems(pages,duplicates);
  return {coverage,pages:[...pages].filter(([route])=>!issues[route]).map(([route,name])=>({route,name})),
    gaps:Object.keys(issues),issues};
}
