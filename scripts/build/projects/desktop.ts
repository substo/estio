import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type { PrismaClient } from "@prisma/client";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { projectConsole, type ProjectCommand } from "./console";
import { directorySession } from "./host";
import type { LocalReader } from "./reader";
import type { QuestionChannel, QuestionHistory } from "./console-question";

const origin="https://projects.dearbuild.invalid";
const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
  '<title>DearBuild projects</title><link rel="stylesheet" href="/console.css"><main></main><script type="module" src="/console.js"></script></html>';
const csp="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// A separate, nonpersistent browser context. Serve only local assets, without a
// listening web port. The credential stays in this process, outside the page.
export async function desktopConsole(db:PrismaClient,credential:string,options:{
  headless?:boolean;width?:number;readers?:readonly LocalReader[];channel?:QuestionChannel;history?:QuestionHistory;
}={}) {
  const authorize=directorySession(db,credential);
  const initial=await authorize();
  const stopped=new AbortController();
  const client=await projectConsole(db,authorize,options.channel && {...options.channel,
    revoked:AbortSignal.any([stopped.signal,options.channel.revoked])},options.history,options.readers);
  const bundle=await build({
    stdin:{resolveDir:process.cwd(),loader:"tsx",contents:`
      import {createRoot} from "react-dom/client";
      import {FormScope} from "./components/form";
      import {ProjectConsole} from "./app/(main)/dearbuild/project-console";
      createRoot(document.querySelector("main")).render(<FormScope theme="light">
        <ProjectConsole request={input=>window.ask(input)}/>
      </FormScope>);`},
    bundle:true,write:false,jsx:"automatic",platform:"browser",format:"esm",
    alias:{react:"next/dist/compiled/react","react-dom":"next/dist/compiled/react-dom",scheduler:"next/dist/compiled/scheduler"},
    define:{"process.env":"{}","process.env.NODE_ENV":JSON.stringify("production")},
  });
  const global=await postcss([tailwindcss]).process(await readFile("app/globals.css","utf8"),{from:"app/globals.css"});
  const css=[global.css,await readFile("components/form/tokens.css","utf8"),await readFile("components/form/form.css","utf8")].join("\n");
  const browser=await chromium.launch({channel:"chrome",headless:options.headless??false,
    args:["--disable-background-networking"],env:{HOME:process.env.HOME??"",PATH:process.env.PATH??""}});
  try {
    const page=await browser.newPage({serviceWorkers:"block",acceptDownloads:false,
      viewport:options.width?{width:options.width,height:844}:null});
    let valid=true;
    let version=0;
    type Scope={project:string}|{source:string}|{list:true}|undefined;
    // Keep only the scope, never a request containing an owner's question or draft.
    // The directory, checkout paths and membership versions stay in this process.
    async function access(scope:Scope) {
      const session=await authorize();
      if (session.user!==initial.user || session.version!==initial.version) throw Error();
      if (!scope) return;
      if ("source" in scope) {
        const source=session.sources.find(s=>s.repository===scope.source);
        if (!source) throw Error();
        return {kind:"preview" as const,source};
      }
      if ("list" in scope) {
        const memberships=await db.$queryRaw<{project:string;membership:string}[]>`
          SELECT p.project,m."reviewVersion"::text AS membership FROM build_connection.profile p
          JOIN "BuildProjectMember" m ON m."projectId"=p.project
          WHERE m."userId"=${initial.user} AND m."revokedAt" IS NULL ORDER BY p.project`;
        return {kind:"list" as const,memberships:new Map(memberships.map(m=>[m.project,m.membership])),
          repositories:new Set(session.sources.map(s=>s.repository))};
      }
      const [row]=await db.$queryRaw<{membership:string;role:string;repository:string}[]>`
        SELECT m."reviewVersion"::text AS membership,m.role,p.repository FROM build_connection.profile p
        JOIN "BuildProjectMember" m ON m."projectId"=p.project
        WHERE p.project=${scope.project} AND m."userId"=${initial.user} AND m."revokedAt" IS NULL`;
      if (!row) throw Error();
      if (row.role!=="OWNER") return {kind:"reviewer" as const,membership:row.membership};
      return {kind:"owner" as const,membership:row.membership,reviewers:session.reviewers,
        source:session.sources.find(s=>s.repository===row.repository)};
    }
    let watching:{scope:Scope;before:Awaited<ReturnType<typeof access>>}|undefined;
    async function close() {
      if(!valid) return;
      valid=false;
      stopped.abort();
      await browser.close();
    }
    const check=async()=>{
      const active=watching;
      try {
        const latest=await access(active?.scope);
        const previous=active?.before;
        if(previous?.kind==="list" && latest?.kind==="list") {
          // A new invitation need not interrupt a draft. Recheck every visible row.
          for(const [id,version] of previous.memberships) if(latest.memberships.get(id)!==version) throw Error();
          for(const repository of previous.repositories) if(!latest.repositories.has(repository)) throw Error();
        } else if(!isDeepStrictEqual(previous,latest)) throw Error();
      } catch { if(active===watching) await close(); }
    };
    await page.route("**/*",route=>{
      const url=route.request().url();
      if (url===origin+"/") return route.fulfill({contentType:"text/html",
        headers:{"Content-Security-Policy":csp,"Cache-Control":"no-store"},body:html});
      if (url===origin+"/console.js") return route.fulfill({contentType:"text/javascript",body:bundle.outputFiles[0].text});
      if (url===origin+"/console.css") return route.fulfill({contentType:"text/css",body:css});
      return route.abort();
    });
    page.on("popup",other=>void other.close());
    await page.exposeBinding("ask",async({frame},command:ProjectCommand)=>{
      if (!valid || frame!==page.mainFrame() || frame.url().split("#")[0]!==origin+"/") throw Error("Session unavailable");
      const current=++version;
      try {
        const scope:Scope=command.action==="list" ? {list:true} :
          command.action==="preview" ? {source:command.source} :
          "project" in command ? {project:command.project} : undefined;
        const before=await access(scope);
        if (!valid || current!==version) throw Error();
        const result=await client(command);
        const after=await access(scope);
        if (!valid || current!==version || !isDeepStrictEqual(before,after)) throw Error();
        watching={scope,before};
        return result;
      } catch { throw Error("Project request unavailable"); }
    });
    await page.goto(origin+"/");
    const timer=setInterval(()=>void check(),15_000);
    const closed=new Promise<void>(resolve=>{
      browser.once("disconnected",()=>{stopped.abort();clearInterval(timer);valid=false;resolve();});
    });
    page.once("close",()=>void close());
    return {page,closed,close,check};
  } catch {
    await browser.close();
    throw Error("Unable to open project console");
  }
}
