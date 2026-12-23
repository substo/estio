// Adapter for a trusted, direct TLS listener. Never install on a proxied
// origin. The operator owns the route observation and the separate signer.
import { randomBytes, sign, type KeyObject } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { TLSSocket } from "node:tls";
import { digest, wireFields, wireMessage, wireRecord } from "../../lib/auth/review-wire";

const observation = wireRecord.pick({generation:true, routed:true});
const unsupported = () => Error("Unsupported ingress");

// One private control message from the release operator. It never comes
// from the request. Reject duplicate JSON names and trailing messages.
export function destination(line: string, port: number) {
  try {
    if (line.length>1024) throw unsupported();
    const {generation, routed} = observation.parse(JSON.parse(line));
    const {at,buildId,fingerprint,revision,slot} = routed;
    if (JSON.stringify({generation,routed:{at,buildId,fingerprint,revision,slot}})+"\n" !== line ||
        (slot==="blue" ? 3001 : 3002)!==port) throw unsupported();
    return {generation,routed};
  } catch { throw unsupported(); }
}

// The private session receives an unmodified TLS stream for estio.co:443
// through the operator's loopback tunnel. Never infer this mode from a
// request, an environment variable or an arbitrary non-standard port.
export const privateReviewPort = 18443;
export type ReviewTransport = "direct" | "private";

function expectedSocket(socket: TLSSocket, transport: ReviewTransport) {
  if (transport === "direct") return socket.localPort === 443;
  return transport === "private" && socket.localPort === privateReviewPort &&
    socket.localAddress === "127.0.0.1" && socket.remoteAddress === "127.0.0.1";
}

// Apply the same origin and internal-header checks before choosing the
// unsigned handler. The signing path rechecks them after reading the body.
export function directReviewFields(req: IncomingMessage, transport: ReviewTransport = "direct") {
  const socket=req.socket;
  if (!(socket instanceof TLSSocket) || !socket.encrypted || !expectedSocket(socket, transport) ||
      !("servername" in socket) || socket.servername!=="estio.co" || req.aborted ||
      req.httpVersion!=="1.1" || req.rawHeaders.some((field,i)=>i%2===0 &&
        /^(?:forwarded|x-forwarded-|x-real-ip$|via$|cf-|cdn-loop$|trailer$|expect$|upgrade$)/i.test(field)))
    throw unsupported();
  return wireFields(req.rawHeaders);
}

function inspect(req:IncomingMessage, transport: ReviewTransport) {
  const fields = directReviewFields(req, transport);
  const target=wireRecord.shape.target.parse(req.method+" https://estio.co"+req.url);
  const length=req.headers["content-length"];
  if (req.method==="GET" ? length!==undefined :
      !length || !/^[1-9][0-9]{0,4}$/.test(length) || Number(length)>65536 ||
      (req.url==="/studio/library" && (length!=="75" || req.headers["content-type"]!=="text/plain")))
    throw unsupported();
  return {target, fields, size:Number(length??0)};
}

// Each caller checks its method, content type and path before buffering.
export async function readDirectBody(req: IncomingMessage, size: number) {
  if (!Number.isSafeInteger(size) || size < 0 || size > 65536 ||
      req.readableDidRead || req.readableEnded || req.readableFlowing !== null || req.destroyed) throw unsupported();
  const bytes=Buffer.alloc(size);
  let offset=0;
  const timer=setTimeout(()=>req.destroy(), 10000);
  timer.unref();
  try {
    for await (const chunk of req) {
      if (!Buffer.isBuffer(chunk) || chunk.length>size-offset) throw unsupported();
      offset+=chunk.copy(bytes,offset);
    }
  } finally { clearTimeout(timer); }
  if (!req.complete || offset !== size || req.rawTrailers.length) throw unsupported();
  return bytes;
}

// Install per independently checked upstream, before middleware or body
// parsing. Retire the instance before a route change. The origin still
// verifies generation and admission on every call, including old in-flight
// requests. The operator never supplies the original path, headers or body.
export function reviewIntake(line:string, port:3001|3002, key:KeyObject, live = () => true,
  transport: ReviewTransport = "direct") {
  const route=destination(line,port);
  if (key.type!=="private" || key.asymmetricKeyType!=="ed25519") throw unsupported();
  let active=true;
  return {
    close() { active=false; },
    async receive(req:IncomingMessage) {
      if (!active || !live() || req.readableDidRead || req.readableEnded || req.readableFlowing!==null || req.destroyed)
        throw unsupported();
      const {target,fields,size}=inspect(req, transport);
      const bytes = await readDirectBody(req, size);
      const last=inspect(req, transport);
      if (!active || !live() || last.target!==target ||
          last.fields!==fields || last.size!==size) throw unsupported();
      const record=wireRecord.parse({...route,target,fields,issued:Date.now(),
        nonce:randomBytes(16).toString("hex"),content:digest(bytes)});
      const data=Buffer.from(JSON.stringify(record)).toString("base64url");
      const token=data+"."+sign(null,wireMessage(data),key).toString("base64url");
      return {port,bytes,token};
    }
  };
}
