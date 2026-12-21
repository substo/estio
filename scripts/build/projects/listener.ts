import { chmod } from "node:fs/promises";
import { trustedSocket } from "./device-socket";
import { createServer } from "node:http";
import type { PrismaClient } from "@prisma/client";
import { projectPost } from "./transport";

// Only signed connector packets. No console login, cookies or public listener.
export async function listenProjects(db:PrismaClient,port:number|string=0) {
  const local=typeof port==="string";
  if(local) await trustedSocket(port,process.getuid!());
  const path="/dearbuild/v1/connector";
  const server=createServer({maxHeaderSize:4096,requestTimeout:10000,headersTimeout:5000}, async(req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    const deny=()=>{res.writeHead(403,{"Connection":"close"});res.end();};
    try {
      const host=local?"localhost":"127.0.0.1:"+req.socket.localPort;
      const h=req.headers;
      const length=Number(h["content-length"]);
      if (req.url!==path || req.method!=="POST" || h.host!==host || (!local && req.socket.remoteAddress!=="127.0.0.1") ||
          h["content-type"]!=="application/json" || h["transfer-encoding"]!==undefined || h["content-encoding"]!==undefined ||
          h.cookie!==undefined || h.origin!==undefined || h.authorization!==undefined || h["proxy-authorization"]!==undefined ||
          Object.values(req.headersDistinct).some(group=>group?.length!==1) ||
          !Number.isInteger(length) || length<1 || length>8192) return deny();
      const parts:Buffer[]=[];
      let size=0;
      for await (const part of req) {
        size+=part.length;
        if(size>length) return deny();
        parts.push(part);
      }
      if(size!==length || !req.complete || res.destroyed) return deny();
      const response=await projectPost(db,new Request("http://"+host+path,{method:"POST",
        headers:{"content-type":"application/json"},body:new Uint8Array(Buffer.concat(parts))}));
      if(!response.ok) return deny();
      res.writeHead(200,{"Content-Type":"application/json"});
      res.end(await response.text());
    } catch { if(!res.headersSent) deny();else res.destroy(); }
  });
  server.maxConnections=16;
  server.setTimeout(10000,socket=>socket.destroy());
  await new Promise<void>((resolve,reject)=>{
    server.once("error",reject);
    const ready=()=>{server.off("error",reject);resolve();};
    if(local) server.listen(port,ready);
    else server.listen(port,"127.0.0.1",ready);
  });
  const address=server.address();
  if (!address) { server.close(); throw Error("No private listener"); }
  if(typeof address==="string") {
    try { await chmod(address,0o660); }
    catch (error) { server.close(); throw error; }
  }
  return {url:typeof address==="string"?address:"http://127.0.0.1:"+address.port+path,
    close:()=>new Promise<void>(resolve=>{server.close(()=>resolve());server.closeIdleConnections();})};
}
