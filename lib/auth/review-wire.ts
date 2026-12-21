import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { publication } from "../build/release-publication";

// Only the first TLS terminator may issue this field. It must reject a supplied
// field, check the exact pre-rewrite target and sign before forwarding. Never
// issue proofs from a normalized Next URL or from Caddy forwarding metadata.
export const wireHeader = "x-estio-library-hop";
export const wireRecord = z.object({
  target: z.enum(["GET https://estio.co/dearbuild", "POST https://estio.co/studio/library",
    "POST https://estio.co/api/build/review"]),
  generation: z.string().regex(/^[a-f0-9]{32}$/), routed: publication,
  nonce: z.string().regex(/^[a-f0-9]{32}$/), issued: z.number().int().positive(),
  fields: z.string().regex(/^[a-f0-9]{64}$/), content: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type Wire = z.infer<typeof wireRecord>;
export function digest(data: string | Uint8Array) {
  return createHash("sha256").update(data).digest("hex");
}

// Caddy replaces forwarding fields. The listener checks them independently.
// Preserve browser header bytes and fail on duplicate or unexpected fields.
const transport = new Set(["connection","x-forwarded-host","x-forwarded-for","x-forwarded-port","x-forwarded-proto","via"]);
export function wireFields(raw: readonly string[]) {
  if (raw.length % 2) throw new Error("Missing field");
  const values = new Map<string,string>();
  for (let i=0; i<raw.length; i+=2) {
    const name=raw[i].toLowerCase(), value=raw[i+1];
    if (name===wireHeader || values.has(name) || !/^[a-z0-9-]+$/.test(name) ||
        !/^[\x20-\x7e]+$/.test(value) || value!==value.trim()) throw new Error("Invalid field");
    values.set(name,value);
  }
  if (values.get("host")!=="estio.co" || values.has("transfer-encoding")) throw new Error("Invalid origin");
  return digest(JSON.stringify([...values.keys()].sort().filter(k=>!transport.has(k)).map(k=>[k,values.get(k)])));
}

export function wireMessage(data:string) {
  return Buffer.from("estio.library.ingress.v1\0"+data,"ascii");
}

export function publicVerifier(base64:string) {
  const bytes=Buffer.from(base64,"base64url");
  const key=createPublicKey({key:bytes,format:"der",type:"spki"});
  if (key.asymmetricKeyType!=="ed25519" || key.export({format:"der",type:"spki"}).toString("base64url")!==base64)
    throw Error("Invalid ingress key");
  return key;
}

export function verifyWire(key:KeyObject, token:string, raw:readonly string[], target:string, port:number, now:number) {
  if (token.length>1600 || !/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]{86}$/.test(token)) return null;
  const [data,signature]=token.split(".");
  if (!verify(null,wireMessage(data),key,Buffer.from(signature,"base64url"))) return null;
  const record=wireRecord.parse(JSON.parse(Buffer.from(data,"base64url").toString("utf8")));
  if (Buffer.from(JSON.stringify(record)).toString("base64url")!==data || record.target!==target ||
      (record.routed.slot==="blue"?3001:3002)!==port || record.fields!==wireFields(raw) ||
      record.issued>now+1000 || now-record.issued>15000) return null;
  return record;
}
