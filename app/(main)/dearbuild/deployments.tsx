import type { DeploymentSnapshot } from "@/lib/build/deployment-queue";

import {createContext} from "react";
import {conversationLink} from "@/lib/build/conversation-links";
import type {ReleaseRecord} from "@/lib/build/work-release";

export const DeploymentContext=createContext<DeploymentSnapshot|null|undefined>(undefined);
export const labels = {
  queued: "Waiting", claimed: "Preparing", deploying: "Deploying", verifying: "Checking release",
  held: "Needs investigation", accepted: "Accepted", blocked: "Blocked", failed: "Failed",
};

export function Deployments({report,links}: {report?: DeploymentSnapshot | null;links?:ReleaseRecord[]}) {
  if (!report) return <p className="text-sm text-form-muted">Deployment queue unavailable.</p>;
  const stale = Math.abs(Date.now()-report.observed) > 60_000;
  const active = report.rows.find(row=>["claimed","deploying","verifying","held"].includes(row.state));
  const recent = report.rows.filter(row=>["accepted","blocked","failed"].includes(row.state));
  const waiting = report.rows.filter(row=>row.state==="queued");
  const origin=(id:number)=>{
    const match=links?.find(t=>t.report?.job?.id===id);
    return match && conversationLink({source:match.source==="app"?"chat":"t3",id:match.id},"work");
  };
  const entry = (row:DeploymentSnapshot["rows"][number]) =>
    <li key={row.id} className="flex flex-wrap items-baseline gap-x-2 py-1">
      <span className="font-medium">#{row.id} {row.area}</span>
      {origin(row.id) && <a className="underline" href={origin(row.id)}>Open thread</a>}
      <code className="text-xs text-form-muted">{row.sha}</code>
      <span className="ml-auto">{labels[row.state]}</span>
      {row.revision && <span className="basis-full text-xs text-form-muted">Release {row.revision}</span>}
    </li>;
  return <section aria-label="Deployment queue" className="rounded-form-block bg-form-surface p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h3 className="font-medium">Deployments</h3>
      <span className="text-xs text-form-muted">All editions · {report.waiting} waiting</span>
    </div>
    {stale && <p role="status">Last known order. No recent Mac update.</p>}
    {report.unconfirmed && <p role="status">Keeper notification unconfirmed.</p>}
    {active && <ul>{entry(active)}</ul>}
    {!!waiting.length && <ol aria-label="Release order" className="divide-y divide-form-border">{waiting.map(entry)}</ol>}
    {report.waiting > waiting.length && <p>Plus {report.waiting-waiting.length} more in line.</p>}
    {!active && !report.waiting && !stale && <p className="text-form-muted">No releases in line.</p>}
    {!!recent.length && <details className="mt-1">
      <summary className="cursor-pointer">Recent results · #{recent[0].id} {labels[recent[0].state]}</summary>
      <ul>{recent.map(entry)}</ul>
    </details>}
  </section>;
}
