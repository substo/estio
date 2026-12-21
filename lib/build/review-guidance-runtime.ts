import "server-only";
import { isDeepStrictEqual } from "node:util";
import { publication } from "./release-publication";
import { readLocalReleaseEvidence } from "./release-evidence";
import { readGuidanceAdmission } from "./review-guidance-admission";
import { createSecretKey } from "node:crypto";
import { PrismaClient, type BuildReviewGuidanceReview } from "@prisma/client";
import { z } from "zod";
import { databaseUrl } from "../database-url";
import { guidancePath, sharePath } from "../auth/host-routing-policy";
import { ownerGuidanceEnabled } from "./owner-filing-access";
import { ownerMode } from "./project-access";
import { guidanceHandler } from "./review-guidance-http";
import type { OwnerReviewDependencies } from "./review-guidance-owner";
import { evidenceLogin } from "./review-guidance-evidence";
import { activeOwnerSession } from "./review-note-history";

const secret = z.string().regex(/^[0-9a-f]{64}$/);
const key = z.object({ id:z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/), hex:secret }).strict();
const ring = z.object({ active:key, verifyOnly:z.array(key).max(16) }).strict();
const config = z.object({ share:secret, review:secret, proof:secret, preview:secret, originals:ring, proofs:ring }).strict();

function configured() {
  const raw = process.env.DEARBUILD_GUIDANCE_KEYS;
  const source = process.env.DATABASE_URL;
  const permitted=ownerMode()==="normal" ? process.env.DEARBUILD_OWNER_MEMORY_ENABLED==="1" : ownerGuidanceEnabled();
  if (!permitted || process.env.DEARBUILD_GUIDANCE_ENABLED !== "1" ||
      process.env.DEARBUILD_REVIEW_ENVIRONMENT !== "production" ||
      !raw || raw.length > 16384 || !source) return null;
  try {
    const keys = config.parse(JSON.parse(raw));
    const signing = [keys.originals,keys.proofs].flatMap(k=>[k.active,...k.verifyOnly]);
    const values = [keys.share,keys.review,keys.proof,keys.preview,...signing.map(k=>k.hex)];
    if (new Set(values).size!==values.length || new Set(signing.map(k=>k.id)).size!==signing.length) return null;
    const url = new URL(databaseUrl(source, process.env.NODE_ENV!=="production"));
    if (url.hash || url.hostname.endsWith(".pooler.supabase.com") || !url.pathname.slice(1) ||
        [...url.searchParams.keys()].some(k=>!["host","schema","sslmode","connection_limit","connect_timeout","pool_timeout"].includes(k)) ||
        url.searchParams.getAll("schema").some(s=>s!=="public") || values.includes(url.password)) return null;
    return { keys, url, raw, source };
  } catch { return null; }
}

const reads:Pick<OwnerReviewDependencies,"lockProject"|"lockOwner"|"readReceipt"> = {
  async lockProject(tx) {
    return (await tx.$queryRaw<unknown[]>`SELECT * FROM guidance_evidence.lock_project()`).length===1;
  },
  async lockOwner(tx,actor) {
    return (await tx.$queryRaw<unknown[]>`SELECT * FROM guidance_evidence.lock_owner(${actor})`).length===1;
  },
  async readReceipt(tx,id) {
    const rows=await tx.$queryRaw<BuildReviewGuidanceReview[]>`SELECT * FROM guidance_evidence.receipt(${id}::uuid)`;
    if(rows.length>1) throw Error("Ambiguous guidance receipt");
    return rows[0]??null;
  }
};

function connect({keys,url,raw,source}:NonNullable<ReturnType<typeof configured>>) {
  const database = (purpose:"share"|"review"|"proof")=>{
    const target=new URL(url);
    target.username="estio_guidance_"+purpose;
    target.password=keys[purpose];
    target.searchParams.set("connection_limit","3");
    return new PrismaClient({datasourceUrl:target.href});
  };
  const decode=(hex:string)=>createSecretKey(Buffer.from(hex,"hex"));
  const signing=({id,hex}:z.infer<typeof key>)=>({id,key:decode(hex)});
  const load=(r:z.infer<typeof ring>)=>({active:signing(r.active),verifyOnly:r.verifyOnly.map(signing)});
  const originals=load(keys.originals);
  const writer=database("share"), reviewer=database("review"), proof=database("proof");
  return {raw,source,writer,reviewer,proof,
    share:guidanceHandler(sharePath,{client:writer,key:decode(keys.preview),originals}),
    review:guidanceHandler(guidancePath,{...reads,client:reviewer,proofClient:proof,originals,proofs:load(keys.proofs)})};
}

// Never fall back to the ordinary web pool. Rotate keys by draining and
// restarting the process. A change to the running configuration closes entry.
let pool:ReturnType<typeof connect>|undefined;
function runtime() {
  const settings=configured();
  if(!settings) return null;
  pool??=connect(settings);
  return pool.raw===settings.raw && pool.source===settings.source ? pool : null;
}

export function guidanceRoute(path:typeof sharePath|typeof guidancePath) {
  const off=path===sharePath?guidanceHandler(sharePath):guidanceHandler(guidancePath);
  return async (request:Request)=>{
    const service=runtime();
    if(!service) return off(request);
    return path===sharePath?service.share(request):service.review(request);
  };
}

// A display hint only. The POST still binds the original request, current
// session, exact author, current filing and serving release on each operation.
export async function guidanceAvailable(actor:{internalUserId:string;clerkUserId:string}) {
  try {
    const service=runtime();
    if(!service || (await activeOwnerSession()).userId!==actor.clerkUserId) return false;
    await Promise.all([evidenceLogin(service.writer,"estio_guidance_share"),
      evidenceLogin(service.reviewer,"estio_guidance_review"),evidenceLogin(service.proof,"estio_guidance_proof")]);
    const [submission,decision,local]=await Promise.all([readGuidanceAdmission({client:service.writer},"share"),
      readGuidanceAdmission({client:service.reviewer}),readLocalReleaseEvidence()]);
    if(!submission || !isDeepStrictEqual(submission,decision) || local.status!=="local-match" ||
        !isDeepStrictEqual(submission.serving,publication.parse(local.current))) return false;
    const found=await service.reviewer.$queryRaw<unknown[]>`
      SELECT 1 FROM public."BuildProjectMember" m WHERE m."projectId"='estio-pilot' AND m."userId"=${actor.internalUserId}
        AND m.role='OWNER' AND m."revokedAt" IS NULL
        AND has_function_privilege(current_user,'guidance_evidence.lock_project()','EXECUTE')
        AND has_function_privilege(current_user,'guidance_evidence.lock_owner(text)','EXECUTE')
        AND has_function_privilege(current_user,'guidance_evidence.receipt(uuid)','EXECUTE')`;
    return found.length===1;
  } catch { return false; }
}
