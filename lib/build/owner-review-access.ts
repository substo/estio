import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { ownerReviewEnabled } from "../auth/dearbuild-review-http";
import { ownerRequestActor } from "./owner-request";
import { adminProject, BuildForbidden, getAdminProject, ownerMode, withOwnerLookup, type BuildAdmin } from "./project-access";

// Only the verified reported entry wraps an operation. The owner remains a
// read-only Build actor. The exception applies solely to Review's own tables.
type Scope = { actor: BuildAdmin; request: Request; check: () => Promise<void>; active: boolean };
const operation = new AsyncLocalStorage<Scope>();

export async function inReportedScope<T>(request: Request, run: () => Promise<T>) {
  if (ownerMode()==="normal") return run();
  if (!ownerReviewEnabled() || operation.getStore() ||
      (request.method!=="GET" && request.method!=="POST")) throw new BuildForbidden();
  return withOwnerLookup(request,request.method,async (actor,check)=>{
    const scope={actor,request,check,active:true};
    try {
      return await operation.run(scope,run);
    } finally { scope.active=false; }
  });
}

function current() {
  const scope=operation.getStore();
  if (!scope?.active || !ownerReviewEnabled() || scope.request.signal.aborted) throw new BuildForbidden();
  return scope;
}

export async function reviewPageActor() {
  if (ownerMode()==="normal") return getAdminProject();
  return current().actor;
}

export async function reviewRequestActor(request:Request, previous?:BuildAdmin) {
  if (ownerMode()==="normal") return ownerRequestActor(request,previous);
  const scope=current();
  if (scope.request!==request || request.method!=="POST" ||
      !request.url.endsWith("/api/build/review") || (previous && scope.actor!==previous)) throw new BuildForbidden();
  await scope.check();
  return scope.actor;
}

export function reviewProject(actor:BuildAdmin, access:"read"|"write") {
  if (ownerMode()==="normal") return adminProject(actor,access);
  const scope=current();
  if (actor!==scope.actor || (access==="write" && scope.request.method!=="POST")) throw new BuildForbidden();
  return adminProject(actor,"read");
}
