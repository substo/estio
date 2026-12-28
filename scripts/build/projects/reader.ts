import { constants } from "node:fs";
import { lstat, open, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { readerRegistration } from "./device-contract";
import { trustedSocket } from "./device-socket";
import type { readProject } from "./connector";
import type { brief } from "./onboard";

type MapView=Awaited<ReturnType<typeof readProject>> & {brief:z.infer<typeof brief>};
export type LocalReader=Awaited<ReturnType<typeof localReader>>;
const capabilities=["read-context","read-guidance"];

async function privateJson(path:string) {
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=await file.stat();
    if(!stat.isFile() || stat.nlink!==1 || stat.uid!==process.getuid!() || stat.mode&0o077 || stat.size>4096) throw Error();
    return JSON.parse(await file.readFile("utf8"));
  } finally {await file.close();}
}

// Operators can set DEARBUILD_PROJECT_READER_DIRS to a JSON array of
// private directories instead of using DEARBUILD_PROJECT_READER_DIR.
// Every directory must have its own key and owner/repository binding.
export async function configuredReaders(env:NodeJS.ProcessEnv) {
  const {DEARBUILD_PROJECT_READER_DIR:single,DEARBUILD_PROJECT_READER_DIRS:many}=env;
  if(many!==undefined && single!==undefined) throw Error("Conflicting reader settings");
  const dirs=many===undefined ? (single?[single]:[]) :
    z.array(z.string().startsWith("/")).min(1).max(200).parse(JSON.parse(many));
  const readers:LocalReader[]=[];
  for(const dir of dirs) {
    const reader=await localReader(dir,env.DEARBUILD_DEVICE_SOCKET??"",Number(env.DEARBUILD_CONNECTOR_UID));
    if(readers.some(r=>r.publicKey===reader.publicKey ||
      (r.account===reader.account && r.repository===reader.repository))) throw Error("Duplicate reader");
    readers.push(reader);
  }
  return readers;
}

// One operator-selected local device for one owner and repository. No path,
// socket, key, command or tool list comes from the browser.
export async function localReader(dir:string,socket:string,uid:number) {
  if(!Number.isSafeInteger(uid) || uid<=0) throw Error();
  await trustedSocket(socket,uid);
  async function identity() {
    const info=await lstat(dir);
    if(!info.isDirectory() || await realpath(dir)!==dir || info.uid!==process.getuid!() || info.mode&0o077) throw Error();
    return readerRegistration.parse(await privateJson(dir+"/reader.json"));
  }
  const enrolled=await identity();
  const {repository,publicKey}=enrolled;
  const grant={harness:"external" as const,publicKey,capabilities};
  const env={DEARBUILD_DEVICE_DIR:dir,DEARBUILD_DEVICE_SOCKET:socket,
    DEARBUILD_CONNECTOR_UID:String(uid),PATH:process.env.PATH!};

  async function verifyIdentity() {
    if(!isDeepStrictEqual(enrolled,await identity())) throw Error();
  }

  async function check(view:MapView,generation:string,device:string) {
    await verifyIdentity();
    const profile={version:1,project:view.project,repository,generation,device,...grant};
    const destination=dir+"/profile.json";
    const previous=await privateJson(destination).catch(error=>{
      if(error.code!=="ENOENT") throw error;
      return undefined;
    });
    if(previous!==undefined && (!previous || !isDeepStrictEqual({...previous,generation},profile))) throw Error();
    // Refresh only this device's generation after explicit confirmation.
    const path=dir+"/"+randomUUID()+".tmp";
    await writeFile(path,JSON.stringify(profile),{mode:0o600,flag:"wx"});
    try {await rename(path,destination);}
    finally {await unlink(path).catch(()=>{});}
    const client=new Client({name:"dearbuild-reader-check",version:"1"});
    const transport=new StdioClientTransport({command:process.execPath,
      args:["--import","tsx","scripts/build/projects/device.ts","mcp"],env,stderr:"ignore"});
    try {
      await client.connect(transport,{timeout:8000});
      const {tools}=await client.listTools();
      if(!isDeepStrictEqual(tools.map(tool=>tool.name).sort(),["dearbuild_read_context","dearbuild_read_guidance"])) throw Error();
      const event=randomUUID();
      const context=await client.callTool({name:"dearbuild_read_context",arguments:{event}});
      if(context.isError || !isDeepStrictEqual(context.structuredContent,{
        version:1,event,operation:"read-context",brief:view.brief,revision:view.revision,
        proposedPages:view.pages.map(({route,name})=>({route,name})),features:view.features
      })) throw Error();
      const {project,target,revision}=view;
      if(target) {
        const checkout={project,repository,revision,harness:"external"};
        const {id:feature,version}=target;
        const id=randomUUID();
        const result=await client.callTool({name:"dearbuild_read_guidance",arguments:{event:id,feature,version,checkout}});
        const last=view.history[0];
        const status=!last?"missing":last.rule===null?"withdrawn":last.version===version?"current":"needs-review";
        const decision=status==="current"?{rule:last.rule,reason:last.reason,source:last.source}:null;
        if(result.isError || !isDeepStrictEqual(result.structuredContent,{
          version:1,event:id,operation:"read-guidance",checkout,guidance:{feature,version,number:last?.number??0,status,decision}
        })) throw Error();
      }
    } finally {await client.close();}
  }
  return {...enrolled,grant,verifyIdentity,check};
}
