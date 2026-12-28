import "server-only";
import { isReviewLoopback } from "../auth/review-loopback";
import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { closedReviewCheckOnly, reportedReviewMode, reviewEnabled } from "../auth/dearbuild-review-http";
import { observeReviewIngress } from "../auth/review-ingress";
import { digest, publicVerifier, verifyWire, wireHeader, type Wire } from "../auth/review-wire";
import { observeReviewListener } from "./serving-review-evidence";
import { checkObserver } from "./review-check";
import { matchesSourceFile, type Publication } from "./release-publication";

type ActivePort = 3001 | 3002;
type Incoming = {
  record: Wire; port: ActivePort; fields: Headers; signal: AbortSignal;
  form: () => Promise<string | null>; claimed: boolean;
};
const symbol = Symbol.for("estio.review.verifiedHop.v1");
const globals = globalThis as typeof globalThis & { [symbol]?: AsyncLocalStorage<Incoming | null> };
const local = globals[symbol] ??= new AsyncLocalStorage<Incoming | null>();

// A subscriber is installed once by instrumentation, before serving traffic.
// Pin the application's own loaded revision and build, including on an idle
// slot that has not yet been published. The gate checks publication later.
export function installReportedIngress() {
  const checkOnly = closedReviewCheckOnly();
  if (process.env.PROCESS_ROLE !== "web" || (!checkOnly && !reviewEnabled()) || reportedReviewMode() !== "reported") return;
  try {
    const key = process.env.DEARBUILD_REVIEW_INGRESS_PUBLIC_KEY!;
    const verify = publicVerifier(key);
    const revision = process.env.ESTIO_WEB_REVISION;
    const port = process.env.PORT;
    const build = readFileSync(".next/BUILD_ID","utf8").replace(/\n$/, "");
    const source = readFileSync(".next/estio-source.sha256","utf8");
    if (process.cwd() !== "/home/martin/estio-app-" + (port === "3001" ? "blue" : "green")) return;
    const loaded = (routed: Publication, active: ActivePort) =>
      process.env.DEARBUILD_REVIEW_INGRESS_PUBLIC_KEY === key && port === String(active) &&
      revision === routed.revision && build === routed.buildId && matchesSourceFile(source, routed);
    const check = checkObserver(verify, loaded);
    const observe = checkOnly ? null : reportedObserver(verify, ({routed}, active) => loaded(routed, active));
    channel("http.server.request.start").subscribe(message => {
      const {request,response} = message as {request: IncomingMessage; response: ServerResponse};
      check(request,response);
      observe?.(request,response);
    });
  } catch { /* Missing deployment evidence leaves Review unavailable. */ }
}

export function reportedObserver(verifier: ReturnType<typeof publicVerifier>, loaded: (value: Wire, port: ActivePort) => boolean) {
  const used = new Map<string,number>();
  return (req: IncomingMessage, res: ServerResponse) => {
    local.enterWith(null);
    observeReviewIngress(req,res);
    // Always replace both observations, including on a reused connection.
    let verified: Incoming | null = null;
    try {
      const socket=req.socket, port=socket.localPort;
      if (res.req!==req ||
          !isReviewLoopback(socket) ||
          (port!==3001 && port!==3002) || !["/dearbuild","/studio/library","/api/build/review"].includes(req.url??"")) return;
      const raw=req.rawHeaders;
      const index=raw.findIndex((v,i)=>i%2===0 && v.toLowerCase()===wireHeader);
      if (index<0 || raw.length%2) return;
      const token=raw[index+1];
      // Consume this one internal envelope before any Next or Clerk processing.
      // Keep every original browser field, including duplicate fields, intact.
      delete req.headers[wireHeader];
      raw.splice(index,2);
      if (!reviewEnabled() || reportedReviewMode()!=="reported") return;
      const now=Date.now();
      const record=verifyWire(verifier,token,raw,req.method+" https://estio.co"+req.url,port,now);
      if (!record || !loaded(record,port)) return;
      for (const [id,expires] of used) if (now>expires) used.delete(id);
      if (used.has(record.nonce) || used.size>=4096) return;
      used.set(record.nonce,record.issued+15000);
      const fields=new Headers();
      for (let i=0;i<raw.length;i+=2) fields.set(raw[i],raw[i+1]);
      if (fields.get("x-forwarded-host")!=="estio.co" || fields.get("x-forwarded-port")!=="443" ||
          fields.get("x-forwarded-proto")!=="https") return;
      const life=new AbortController();
      res.once("close",()=>life.abort());
      let form: Incoming["form"]=async()=>null;
      if (req.url==="/dearbuild") {
        if (record.content!==digest("") || fields.has("content-length")) return;
        observeReviewIngress(req,res,()=>record.target);
      } else if (req.url==="/studio/library") {
        if (fields.get("content-length")!=="75" || fields.get("content-type")!=="text/plain") return;
        form=observeForm(req,life.signal,record.content);
      }
      verified={record,port,fields,signal:life.signal,form,claimed:false};
    } catch { /* Never throw into a Node diagnostic channel. */ }
    finally {
      observeReviewListener(req,res);
      local.enterWith(verified);
    }
  };
}

// A passive listener does not start the request flowing before Next. The
// dynamic page can finish reading the form if middleware did not consume it.
function observeForm(req: IncomingMessage, signal: AbortSignal, expected: string) {
  let text="";
  const result=new Promise<string|null>(resolve=>{
    const timeout=setTimeout(()=>resolve(null),5000);
    timeout.unref();
    const finish=(value:string|null)=>{clearTimeout(timeout); resolve(value);};
    signal.addEventListener("abort",()=>finish(null),{once:true});
    EventEmitter.prototype.on.call(req,"data",(bytes:Buffer)=>{
      if (!Buffer.isBuffer(bytes) || text.length+bytes.length>75) return finish(null);
      text+=bytes.toString("latin1");
    });
    req.once("end",()=>finish(req.complete && /^reserved=[a-f0-9]{64}\r\n$/.test(text) &&
      digest(text)===expected ? text : null));
  });
  return () => { if (!req.readableEnded) req.resume(); return result; };
}

export function claimReportedRequest(target:Wire["target"]) {
  const state=local.getStore();
  if (!state || state.claimed || state.signal.aborted || state.record.target!==target ||
      !reviewEnabled() || reportedReviewMode()!=="reported") return null;
  state.claimed=true;
  return state;
}
