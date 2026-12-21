import assert from "node:assert/strict";
import { request as tlsRequest } from "node:https";
import { request, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { randomBytes, randomUUID, sign } from "node:crypto";
import test from "node:test";
import { startReported } from "./reported.fixture";
import { digest, wireFields, wireHeader, wireMessage, wireRecord } from "../../lib/auth/review-wire";
import { launchHeader, reportHeader } from "../../lib/auth/dearbuild-review-http";
import { body, locationId, origin } from "../../lib/build/review-authority.test.fixture";
import { setup } from "./database.fixture";
import { checkProxy } from "./proxy.fixture";
import { proxy } from "./runtime.fixture";

const proofHeader="x-dearbuild-review-proof";
const random=()=>randomBytes(32).toString("hex");
const selection="active_location_id="+locationId;

test("stock Next pages, server listener, real Review handler and release gate",async t=>{
  const runtime=await setup(t,"reported");
  const {fixture,db}=runtime;
  for(const port of [3001,3002] as const) await t.test("listener "+port,async t=>{
    const tls=process.env.REVIEW_TRANSPORT==="caddy";
    if(tls) await t.test("verify exact dashboard port", t=>checkProxy(t,fixture,port));
    const {publication,generation,privateKey,close}=await startReported(t,runtime,port);
    const upstream=tls ? await proxy(t,fixture,port,"candidate") : undefined;
    function send(action:string, bytes=body, extra:Record<string,string>={}, signed=true, forwarded=true) {
      const home=action==="open", render=action==="render";
      const path=home?"/dearbuild":render?"/studio/library":"/api/build/review";
      const method=home?"GET":"POST";
      const headers:Record<string,string>={host:"estio.co","x-forwarded-host":"estio.co","x-forwarded-port":"443",
        "x-forwarded-proto":"https",...(forwarded && {"x-forwarded-for":"127.0.0.1"}),"sec-fetch-mode":render || home?"navigate":"same-origin","sec-fetch-site":"same-origin",
        "sec-fetch-dest":render || home?"document":"empty",cookie:selection,
        referer:origin+(["issue","begin","cancel","render","open"].includes(action)?"/dearbuild":"/studio/library"),
        ...(!home && {origin,"content-length":String(Buffer.byteLength(bytes)),
          "content-type":render?"text/plain":action==="begin"||action==="collect"?"text/plain;charset=UTF-8":"application/json"}),
        ...(!home && !render && {"x-dearbuild-review-action":action,"x-studio-tenant":locationId}),...extra};
      if(upstream) {
        for(const key of Object.keys(headers)) if(key.startsWith("x-forwarded-")) delete headers[key];
        headers["user-agent"]="DearBuild fixture";
        headers["accept-encoding"]="identity";
      }
      const record=wireRecord.parse({target:method+" "+origin+path,generation,routed:publication,nonce:random().slice(0,32),
        issued:Date.now(),fields:wireFields(Object.entries(headers).flat()),content:digest(bytes)});
      const data=Buffer.from(JSON.stringify(record)).toString("base64url");
      if(signed) headers[wireHeader]=data+"."+sign(null,wireMessage(data),privateKey).toString("base64url");
      return new Promise<{status:number;body:string;headers:IncomingHttpHeaders}>((resolve,reject)=>{
        const receive=(res:IncomingMessage)=>{
          let result="";
          res.on("data",chunk=>result+=chunk);
          res.once("end",()=>resolve({status:res.statusCode!,body:result,headers:res.headers}));
          res.once("error",reject);
        };
        const target={host:"127.0.0.1",port,path,method,headers};
        const req=upstream ? tlsRequest({...target,...upstream,servername:"estio.co",agent:false},receive)
          : request(target,receive);
        req.setTimeout(15000,()=>req.destroy(new Error("Request timeout")));
        req.once("error",reject);
        req.end(bytes);
      });
    }
    const before=await db.buildReviewNote.count();
    assert.ok((await send("open","",{},false)).body.includes("ordinary-home"));
    const home=await send("open","");
    assert.ok(home.body.includes("eligible-home"),"authorized GET "+home.status);
    const seed=random(), commitment=digest("library-v1:"+seed), start="library-v1:"+commitment;
    assert.equal((await send("begin",start,{},false)).status,403);
    assert.equal((await send("begin",start)).status,204);
    const render=await send("render","reserved="+commitment+"\r\n");
    const id=render.body.match(/data-render="([a-f0-9]{32})"/)?.[1];
    assert.ok(id,"reserved Library POST "+render.status);
    const reference=await send("collect",id+":"+seed);
    assert.equal(reference.status,200);
    const proof=random();
    const issued=await send("issue",body,{[proofHeader]:digest("dearbuild.review.document.v1:"+reference.body+":"+proof)});
    assert.equal(issued.status,204);
    const selector=issued.headers[launchHeader] as string;
    const fields={[launchHeader]:selector,[proofHeader]:proof};
    const cookie=(response:typeof issued)=>selection+"; "+response.headers["set-cookie"]![0].split(";")[0];
    const session=await send("exchange",body,{...fields,"x-dearbuild-review-document":reference.body,cookie:cookie(issued)});
    assert.equal(session.status,204);
    const current={...fields,cookie:cookie(session)};
    assert.equal((await send("check",body,current)).status,204);
    const bytes=JSON.stringify({eventId:randomUUID(),comment:"Private comment",
      selection:{kind:"page",routeTemplate:"/studio/library",viewportClass:"wide"}});
    const save=(forwarded=true)=>send("note",bytes,{...current,[reportHeader]:"library-save-v1:"+digest("library-save-v1:"+selector+":"+bytes)},true,forwarded);
    // Next supplies the loopback address if the proxy omitted this field.
    if (!upstream) assert.equal((await save(false)).status,403);
    const receipt=await save();
    assert.equal(receipt.status,200);
    assert.ok((await save()).body===receipt.body);
    assert.equal((await send("end",body,current)).status,204);
    assert.equal((await save()).status,403);
    assert.equal(await db.buildReviewNote.count(),before+1);
    await close();
    assert.ok((await send("open","")).body.includes("ordinary-home"));
  });
});
