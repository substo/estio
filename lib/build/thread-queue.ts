import {launchId} from "./thread-identity";
import {matchesCompletedRun,type TrackedThread} from "./tracked-threads";
import type {SyncView} from "./thread-sync";

export const queueLabels={
  waiting:"Waiting",processing:"Processing",checking:"Checking T3",active:"In progress",
  incomplete:"Incomplete",paused:"Paused",manual:"Manual analysis",failed:"Needs review",processed:"Processed"
};
export type QueueState=keyof typeof queueLabels;

// Each row has exactly one state, even when a previous run has a report.
// Reflect the relay's admission rules. Message archive jobs are independent.
export function queueState(t:TrackedThread,sync:SyncView|undefined,newer=false,now=Date.now()):QueueState{
  const {snapshot:s,knowledge:k}=t;
  const history=t.historical && !sync?.backfill?.enabled;
  if(t.analysis==="queued") {
    if(!t.requested || (now-Date.parse(t.requested)>=180000 && (t.processing || !(t.background && t.background>0)))) return "failed";
    return t.processing ? "processing" : history ? "paused" : "waiting";
  }
  if(history && t.requested) return "paused";
  if(t.requested) return now-Date.parse(t.requested)<60000?"checking":"failed";
  if(newer) return "checking";
  if(t.analysis==="failed" || !s) return "failed";
  if(["failed","cancelled","rolled_back","interrupted"].includes(s.status)) return "failed";
  if(s.status!=="completed" || s.waiting || s.pending || s.background || !s.runs) return "active";
  if(k && (k.runs>s.runs || Date.parse(k.updated)>Date.parse(s.updated))) return "failed";
  if(t.progress) return "incomplete";
  if(matchesCompletedRun(s,k) && k?.outcomes!==undefined) return "processed";
  if(t.background===-1) return "paused";
  if(!sync) return "checking";
  if(history || (k && k.runs===s.runs && !sync.backfill?.enabled)) return "paused";
  if(launchId.safeParse(t.threadId).success){
    if(sync.launchAnalysis===false) return "paused";
    if((!k || t.oneTime) && !sync.launchAnalysis) return "manual";
  }
  return "waiting";
}
