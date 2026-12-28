import "server-only";
import type { Prisma } from "@prisma/client";
import { associationPath, guidancePath, sharePath, type OwnerPostPath } from "../auth/host-routing-policy";
import { adminProject, BuildForbidden, ownerMode, validBuildCredential, type BuildAdmin } from "./project-access";

// Reading history alone never permits new observations.
export function ownerFeedbackEnabled() {
  return ownerMode() === "lookup" && process.env.DEARBUILD_OWNER_HISTORY_ENABLED === "1" &&
    process.env.DEARBUILD_REVIEW_ENVIRONMENT === "production" && process.env.DEARBUILD_OWNER_FEEDBACK_ENABLED === "1";
}

// Independent of new capture. The owner can still correct an existing filing
// while Review is closed. No ordinary Build command inherits these exceptions.
export function ownerFilingEnabled() {
  return ownerMode()==="lookup" && process.env.DEARBUILD_OWNER_HISTORY_ENABLED==="1" &&
    process.env.DEARBUILD_REVIEW_ENVIRONMENT==="production" &&
    process.env.DEARBUILD_OWNER_FILING_ENABLED==="1" &&
    validBuildCredential(process.env.DEARBUILD_ASSOCIATION_REVIEW_KEY);
}

export function ownerPinCorrectionsEnabled() {
  return ownerFilingEnabled() && process.env.DEARBUILD_OWNER_PIN_CORRECTIONS_ENABLED === "1";
}

// This pilot records owner feedback only. It never grants routing authority.
export function ownerRoutingAuditEnabled() {
  return process.env.DEARBUILD_OWNER_ROUTING_AUDIT_ENABLED==="1" &&
    process.env.DEARBUILD_OWNER_ROUTING_READ_ENABLED==="1" &&
    (ownerMode()==="normal" ? process.env.DEARBUILD_OWNER_MEMORY_ENABLED==="1" : ownerFilingEnabled());
}

// An enrolled receiver is also required. These switches alone grant no access.
export function ownerRoutingEnabled() {
  if (process.env.DEARBUILD_OWNER_ROUTING_WRITE_ENABLED!=="1") return false;
  return ownerMode()==="normal" ? process.env.DEARBUILD_OWNER_MEMORY_ENABLED==="1" :
    ownerFilingEnabled() && process.env.DEARBUILD_OWNER_ROUTING_READ_ENABLED==="1";
}

export function ownerGuidanceEnabled() {
  return ownerFilingEnabled() && process.env.DEARBUILD_OWNER_GUIDANCE_ENABLED==="1" &&
    process.env.DEARBUILD_GUIDANCE_ENABLED==="1";
}

export function assertCommentPath(path:OwnerPostPath) {
  if (path===associationPath ? !ownerFilingEnabled() :
      (path!==sharePath && path!==guidancePath) || !ownerGuidanceEnabled()) throw new BuildForbidden();
}

// Scope the only Product memory append to one transaction and one actor.
// No arbitrary memory command, approval, dismissal or second pair may use it.
const submission=new WeakMap<Prisma.TransactionClient,BuildAdmin>();
export async function inOwnerSubmission<T>(tx:Prisma.TransactionClient, actor:BuildAdmin, run:()=>Promise<T>) {
  if (!ownerGuidanceEnabled() || submission.has(tx) || "$transaction" in tx) throw new BuildForbidden();
  adminProject(actor,"read");
  submission.set(tx,actor);
  try { return await run(); }
  finally { submission.delete(tx); }
}

export function requirePairWriter(tx:Prisma.TransactionClient,actor:BuildAdmin) {
  if (ownerMode()==="normal") return adminProject(actor,"write");
  if (!ownerGuidanceEnabled() || submission.get(tx)!==actor) throw new BuildForbidden();
  submission.delete(tx);
  return adminProject(actor,"read");
}
