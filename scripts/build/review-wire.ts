// Adapter for a trusted, direct TLS listener. Never install on a proxied
// origin. The operator owns the route observation and the separate signer.
import { randomBytes, sign, type KeyObject } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { TLSSocket } from "node:tls";
import { digest, wireFields, wireMessage, wireRecord, type Wire } from "../../lib/auth/review-wire";

export function attestOriginal(req:IncomingMessage, bytes:Buffer, route:Pick<Wire,"generation"|"routed">, key:KeyObject) {
  const socket=req.socket;
  if (!(socket instanceof TLSSocket) || !socket.encrypted || socket.localPort!==443 ||
      !("servername" in socket) || socket.servername!=="estio.co" || !req.complete || req.aborted ||
      req.httpVersion!=="1.1" || key.type!=="private" || key.asymmetricKeyType!=="ed25519" ||
      req.rawHeaders.some((field,i)=>i%2===0 && /^(?:forwarded|x-forwarded-|via$|cf-|cdn-loop$)/i.test(field)) ||
      (req.headers["content-length"]??"0")!==String(bytes.length) || bytes.length>65536 ||
      (req.method==="GET" && bytes.length!==0)) throw Error("Unsupported ingress");
  const record=wireRecord.parse({target:req.method+" https://estio.co"+req.url,
    generation:route.generation,routed:route.routed,issued:Date.now(),nonce:randomBytes(16).toString("hex"),
    fields:wireFields(req.rawHeaders),content:digest(bytes)});
  const data=Buffer.from(JSON.stringify(record)).toString("base64url");
  return data+"."+sign(null,wireMessage(data),key).toString("base64url");
}
