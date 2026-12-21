import "server-only";
import { createSecretKey } from "node:crypto";
import { headers } from "next/headers";
import { resolveTenantContext } from "../auth/tenant-context";
import { reviewHeaders, reviewPostInput } from "../auth/dearbuild-review-http";
import { digest } from "../auth/review-wire";
import { isReviewIngress } from "../auth/review-ingress";
import { getStudioAccess } from "../studio/access";
import { inReportedScope, reviewPageActor } from "./owner-review-access";
import { projectIdOf } from "./project-access";
import { claimReportedRequest } from "./reported-ingress";
import { readLocalReleaseEvidence } from "./release-evidence";
import { samePublication } from "./review-document-evidence";
import { renderLibraryReviewLaunch } from "./review-authority";
import { getReviewHostHint, type LibraryReviewPage } from "./review-host-gate";
import { reservedHost } from "./review-launch-evidence";
import { handleReviewPost } from "./review-post";
import { consumeIngressProof, readReviewPublication } from "./review-publication-admission";
import { bindReviewListener, originalReviewHeaders, servingReviewEvidence } from "./serving-review-evidence";

type Wire = NonNullable<ReturnType<typeof claimReportedRequest>>;
const library = "/studio/library";
const api = "/api/build/review";
const origin = "https://estio.co";
const actionHeader = "x-dearbuild-review-action";

async function opening(wire:Wire) {
  const secret=process.env.DEARBUILD_REPORTED_LAUNCH_KEY;
  if (!secret || !/^[0-9a-f]{64}$/.test(secret) || wire.signal.aborted) return null;
  const gate=await readReviewPublication(async()=>{
    const active=await readLocalReleaseEvidence();
    return active.status==="local-match" ? active.current : null;
  });
  if (!gate || wire.signal.aborted || gate.generation!==wire.record.generation ||
      !samePublication(gate.serving,wire.record.routed) ||
      !await consumeIngressProof(wire.record) || wire.signal.aborted) return null;
  return {gate,key:createSecretKey(Buffer.from(secret,"hex"))};
}

async function dependencies(wire:Wire, request:Request, form?:string) {
  const opened=await opening(wire);
  if (!opened) return null;
  const {gate,key}=opened;
  const actor=await reviewPageActor();
  const tenant=await resolveTenantContext();
  if (!actor || tenant?.app!=="estio" || tenant.resolution?.status!=="authorized" ||
      tenant.resolution.user?.id!==actor.internalUserId || !tenant.locationId) return null;
  const locationId=tenant.locationId;
  const access=await getStudioAccess(locationId);
  if (!access || access.userId!==actor.clerkUserId || access.locationId!==locationId ||
      access.app!=="estio" || wire.signal.aborted || request.signal.aborted) return null;
  const scope={projectId:projectIdOf(actor.project),reviewerId:actor.internalUserId,
    locationId,origin,edition:"estio",environment:"production",routeTemplate:library} as const;
  const fromListener=wire.fields.get(actionHeader);
  const fromRoute=request.headers.get(actionHeader);
  const source={request,activePort:wire.port,method:"POST",origin,generation:wire.record.generation,
    routed:wire.record.routed} as const;
  const response={request,scope,view:"saved-sources",generation:gate.generation,artifact:gate.serving} as const;
  const {read,readAdmission}=servingReviewEvidence(request,()=>{
    if (wire.signal.aborted) return null;
    if (form && fromListener===null) return {...source,originalTarget:library,action:"render",form};
    if (fromListener!=="begin" && fromListener!=="cancel" && fromListener!=="collect" &&
        fromListener!=="exchange" && fromListener!=="note") return null;
    return {...source,originalTarget:api,action:fromListener};
  },()=>{
    if (wire.signal.aborted) return null;
    if (form && fromRoute===null) return {...response,action:"render",initialDocument:true};
    if (fromRoute!=="begin" && fromRoute!=="cancel" && fromRoute!=="collect" &&
        fromRoute!=="exchange" && fromRoute!=="note") return null;
    return {...response,action:fromRoute};
  });
  return {mode:"reported",key,read,note:{readAdmission,readOriginal:originalReviewHeaders}} as const;
}

export async function reportedPost(request:Request) {
  const deny=()=>new Response(null,{status:403,headers:reviewHeaders});
  try {
    const wire=claimReportedRequest("POST https://estio.co/api/build/review");
    if (!wire || !bindReviewListener(request) || request.url!=="https://localhost:"+wire.port+api ||
        !reviewPostInput(request,true) || request.bodyUsed || request.signal.aborted) return deny();
    for (const [name,value] of wire.fields) if (request.headers.get(name)!==value) return deny();
    const length=wire.fields.get("content-length");
    if (!length || !/^[1-9][0-9]{0,4}$/.test(length) || Number(length)>65536) return deny();
    // Node has already enforced Content-Length. Keep the service's own reader
    // and exact retry bytes intact, including for non-JSON launch requests.
    const bytes=new Uint8Array(await request.clone().arrayBuffer());
    if (bytes.length!==Number(length) || digest(bytes)!==wire.record.content) return deny();
    return await inReportedScope(request,async()=>{
      const source=await dependencies(wire,request);
      return source ? await handleReviewPost(request,source) : deny();
    });
  } catch { return deny(); }
}

// Called only by the two actual dynamic page components. No header selects
// a view. The Library page has already read its authorized saved sources.
type ReportedDocument = {
  hint: NonNullable<Awaited<ReturnType<typeof getReviewHostHint>>>;
  renderId?: string;
};
export async function reportedDocument(page: Parameters<typeof getReviewHostHint>[0]): Promise<ReportedDocument | null> {
  const h=await headers();
  if (page.path==="/dearbuild") {
    const wire=claimReportedRequest("GET https://estio.co/dearbuild");
    if (!wire || !isReviewIngress(page.path,h) || !await opening(wire) ||
        wire.fields.get("cookie")!==h.get("cookie")) return null;
    const request=new Request(origin+page.path,{headers:wire.fields,signal:wire.signal});
    return inReportedScope(request,async()=>{
      const hint=await getReviewHostHint(page);
      return hint && !wire.signal.aborted ? {hint} : null;
    });
  }
  return render(page,h);
}

async function render(page:LibraryReviewPage, h:Headers) {
  const wire=claimReportedRequest("POST https://estio.co/studio/library");
  if (!wire || wire.fields.has(actionHeader)) return null;
  for (const [name,value] of wire.fields) {
    // Next merges the document middleware's stricter response cache policy
    // into the request that reaches the page. Keep the signed browser value
    // on the request used for authorization and release checks.
    if (name==="cache-control" && value==="max-age=0" && h.get(name)==="private, no-store") continue;
    if (h.get(name)!==value) return null;
  }
  const request=new Request("https://localhost:"+wire.port+library,{method:"POST",headers:wire.fields,signal:wire.signal});
  if (!bindReviewListener(request)) return null;
  const form=await wire.form();
  if (!form || wire.signal.aborted) return null;
  return inReportedScope(request,async()=>{
    const {account,session,location}=await reservedHost(page);
    const source=await dependencies(wire,request,form);
    if (!source) return null;
    const renderId=await renderLibraryReviewLaunch(page,source);
    return renderId && !wire.signal.aborted ? {hint:{account,session,location},renderId} : null;
  });
}
