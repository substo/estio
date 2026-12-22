import "server-only";
import { createHash } from "node:crypto";
import type { ReviewHistoryEntry } from "./review-note-history";
import type { RoutingPreviewRequest } from "./routing-owner-preview-api";
import type { AuditWrite } from "./routing-audit-api";
import { ownerRoutingAuditEnabled } from "./owner-filing-access";

type Scope=Pick<RoutingPreviewRequest,"eventId"|"classificationRevision">;
type Observation={ serverAdvice:AuditWrite["reportedAdvice"]; previewedAt:Date };
const runtime=globalThis as typeof globalThis & {dearbuildPreviewHistory?:Map<string,Observation>};
const recent=runtime.dearbuildPreviewHistory ??= new Map();
const ttl=5*60_000;

function key({actor,sessionId}:ReviewHistoryEntry,{eventId,classificationRevision}:Scope) {
  return createHash("sha256").update(JSON.stringify([actor.project.projectId,actor.internalUserId,
    actor.clerkUserId,sessionId,eventId,classificationRevision])).digest("hex");
}

// A bounded observation of the last response prepared here. No prompts,
// discussion purposes, receiver capabilities, grants or raw identifiers.
// Different tabs of the same session can receive different recommendations.
export function observeRoutingPreview(entry:ReviewHistoryEntry,scope:Scope,advice:Observation["serverAdvice"]|"unfiled") {
  if (!ownerRoutingAuditEnabled() || !scope.classificationRevision || advice==="unfiled") return;
  const now=Date.now();
  for (const [id,row] of recent) if (now-row.previewedAt.getTime()>=ttl) recent.delete(id);
  const id=key(entry,scope);
  recent.delete(id);
  if (recent.size>=512) recent.delete(recent.keys().next().value!);
  recent.set(id,{serverAdvice:advice,previewedAt:new Date(now)});
}

export function recentRoutingPreview(entry:ReviewHistoryEntry,scope:Scope) {
  const id=key(entry,scope);
  const row=recent.get(id);
  if (!row) return;
  const age=Date.now()-row.previewedAt.getTime();
  if (age>=0 && age<ttl) return row;
  recent.delete(id);
}
