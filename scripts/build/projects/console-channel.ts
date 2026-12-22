import { once } from "node:events";
import { constants } from "node:fs";
import { lstat, open, readlink, realpath } from "node:fs/promises";
import { dirname } from "node:path";
import WebSocket from "ws";
import { z } from "zod";
import { questionReceipts } from "./question-receipts";
import type { QuestionChannel } from "./console-question";
import { projectId } from "./onboard";

const absolute=z.string().startsWith("/");
const name=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/);
const config=z.object({
  user:z.string().min(1),project:projectId,device:z.string().uuid(),provider:name,model:name,
  root:absolute,ledgerDirectory:absolute,generation:z.string().uuid(),
  socket:absolute.max(98).regex(/^\/[A-Za-z0-9./_-]+\/codex\.sock$/),
  socketUid:z.number().int().positive(),
}).strict();

// Use a dedicated private server. Never discover an interactive Codex session,
// load an account profile, follow a redirect or connect to a network address.
async function loadProfile(file:string) {
  if(!file.startsWith("/") || await realpath(file)!==file) throw Error();
  const fd=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const settings=await (async()=>{
    try {
      const meta=await fd.stat();
      if(!meta.isFile() || meta.uid!==process.getuid!() || meta.nlink!==1 || meta.size>8192 || meta.mode&0o077) throw Error();
      return config.parse(JSON.parse(await fd.readFile("utf8")));
    } finally {await fd.close();}
  })();
  const {ledgerDirectory,...profile}=settings;
  const receipts=questionReceipts(ledgerDirectory,profile.generation);
  return {...profile,receipts};
}

export async function connectQuestionChannel(file:string) {
  const profile=await loadProfile(file);
  return connect(profile);
}

// Keep the signed-in owner's local history available during a server outage.
export async function openQuestionConsole(file:string) {
  const profile=await loadProfile(file);
  const {project,user,receipts}=profile;
  const history={project,user,receipts};
  try {return {history,...await connect(profile)};}
  catch {return {history,channel:undefined,close:()=>{}};}
}

async function connect({socket,socketUid,...profile}:Awaited<ReturnType<typeof loadProfile>>) {
  async function endpoint() {
    const parent=await lstat(dirname(socket));
    const entry=await lstat(socket);
    if(await realpath(dirname(socket))!==dirname(socket) || !parent.isDirectory() || parent.uid!==socketUid ||
      (parent.mode&0o027)!==0 || entry.uid!==socketUid || entry.nlink!==1) throw Error();
    // macOS Codex publishes a single link into its per-user daemon directory.
    // Pin that exact endpoint. Never pass a link to the WebSocket client.
    let path=socket;
    if(entry.isSymbolicLink()) {
      path=await readlink(socket);
      if(dirname(path)!=="/private/tmp/codex-daemon-"+socketUid || !/\/[0-9a-f]{64}$/.test(path)) throw Error();
      const daemon=await lstat(dirname(path));
      if(!daemon.isDirectory() || daemon.uid!==socketUid || daemon.mode&0o077) throw Error();
    }
    const target=await lstat(path);
    if(await realpath(path)!==path || !target.isSocket() || target.uid!==socketUid || target.nlink!==1 ||
      target.mode&0o007) throw Error();
    return {path,id:[entry.dev,entry.ino,target.dev,target.ino].join("-")};
  }
  const pinned=await endpoint();
  const ws=new WebSocket("ws+unix://"+pinned.path+":/",{
    handshakeTimeout:5000,followRedirects:false,maxPayload:2_000_000,perMessageDeflate:false,
  });
  const revoke=new AbortController();
  let next=0;
  let pending:{id:number;resolve:(result:unknown)=>void;reject:()=>void}|undefined;
  let wake:(()=>void)|undefined;
  const queue:unknown[]=[];
  let collecting=false;
  let bytes=0;
  function close() {
    if(revoke.signal.aborted) return;
    revoke.abort();
    pending?.reject();
    pending=undefined;
    queue.length=0;
    wake?.();
    ws.terminate();
  }
  ws.on("error",close);
  ws.on("close",close);
  ws.on("message",(data,binary)=>{
    try {
      if(binary || !Buffer.isBuffer(data)) throw Error();
      const message=JSON.parse(data.toString("utf8"));
      if(message.id!==undefined) {
        // A server request for approval, input or tool execution stops the
        // private session. A request can never act as a response.
        if(!pending || message.id!==pending.id || "method" in message || !("result" in message) || message.error)
          throw Error();
        pending.resolve(message.result);
        pending=undefined;
      } else if(collecting && (message.method==="item/completed" || message.method==="turn/completed")) {
        bytes+=data.length;
        if(bytes>2_000_000 || queue.length>=256) throw Error();
        queue.push(message);
        wake?.();
      }
    } catch {close();}
  });
  async function rpc(method:string,params:object) {
    try {
      const current=await endpoint();
      if(current.path!==pinned.path || current.id!==pinned.id) throw Error();
    } catch {close();throw Error("Question channel unavailable");}
    if(pending || ws.readyState!==WebSocket.OPEN ||
       !["initialize","thread/start","thread/read","mcpServerStatus/list","mcpServer/tool/call","turn/start"].includes(method))
      throw Error();
    if(method==="turn/start") {
      if(collecting) throw Error();
      collecting=true;
      bytes=0;
    }
    const timer=setTimeout(close,15000);
    try {
      return await new Promise<unknown>((resolve,reject)=>{
        const id=++next;
        pending={id,resolve,reject:()=>reject(Error())};
        ws.send(JSON.stringify({jsonrpc:"2.0",id,method,params}));
      });
    } finally {clearTimeout(timer);}
  }
  async function* notifications(signal:AbortSignal) {
    signal.addEventListener("abort",close,{once:true});
    try {
      if(signal.aborted) close();
      while(!revoke.signal.aborted) {
        if(!queue.length) await new Promise<void>(resolve=>{wake=resolve;});
        wake=undefined;
        if(queue.length) yield queue.shift();
      }
    } finally {
      signal.removeEventListener("abort",close);
      collecting=false;
      queue.length=0;
    }
  }
  try {
    await once(ws,"open");
    await rpc("initialize",{clientInfo:{name:"dearbuild_console",version:"1"},capabilities:{experimentalApi:true}});
    ws.send(JSON.stringify({jsonrpc:"2.0",method:"initialized"}));
    const channel:QuestionChannel={...profile,rpc,notifications,revoked:revoke.signal};
    return {channel,close};
  } catch {close();throw Error("Question channel unavailable");}
}
