"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { evidenceHref } from "@/lib/studio/knowledge-evidence-policy";
import type { KnowledgeMaintenanceStatus } from "@/lib/studio/knowledge-maintenance-policy";
import { subjectRecentChangesHref } from "@/lib/studio/knowledge-v2-review-policy";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { maintainSubject } from "../maintenance-actions";

const outcomeMessage: Record<string, string> = {
  queued: "The comparison is queued for your Mac.",
  busy: "This subject already has a comparison or proposal.",
  unchanged: "All eligible outline sections have been compared.",
  no_change: "This pass found no justified outline change.",
  insufficient_context: "A comparison needs at least two topics and accepted evidence.",
  manual_only: "Review this subject manually because it contains restricted or local-only material.",
  device_unavailable: "Bring an updated paired Mac online with an available Research subscription.",
  applied: "The change is in History. Use Undo there to restore the earlier outline.",
  dismissed: "Proposal dismissed.",
  stale: "The outline, evidence, or permissions changed. Run a new comparison.",
  failed: "The Mac stopped before finishing the comparison. You can try again.",
  cancelled: "The comparison stopped.",
};

export function SubjectMaintenance({ locationId, subjectId, status }: {
  locationId: string;
  subjectId: string;
  status: KnowledgeMaintenanceStatus;
}) {
  const router = useRouter();
  const requests = useKnowledgeRequestIds();
  const [notice, setNotice] = useState("");
  const [pending, transition] = useTransition();
  const active = status.state === "queued" || status.state === "running";
  const proposal = status.proposal;
  const change = proposal?.change;
  const stateMessage = status.state === "running" ? "The Mac is comparing the outline."
    : status.state === "unchanged" ? outcomeMessage.no_change
    : status.state && status.state !== "pending" ? outcomeMessage[status.state] : "";
  const submit = (action: "start" | "approve" | "dismiss") => {
    setNotice("");
    transition(async () => {
      const key = `${action}:${status.runId ?? subjectId}`;
      try {
        const result = await maintainSubject({ locationId, subjectId, requestId: requests.idFor(key), action,
          runId: action === "start" ? null : status.runId });
        if (!result.ok) {
          if (result.status !== 503) requests.complete(key);
          setNotice(result.error);
          return;
        }
        requests.complete(key);
        const checks = result.data.checks ?? 0;
        const summaries = result.data.summaries ?? 0;
        setNotice([
          outcomeMessage[result.data.outcome],
          checks ? `Source checks queued: ${checks}.` : "",
          summaries ? `Topics marked for summary refresh: ${summaries}.` : "",
        ].filter(Boolean).join(" "));
        router.refresh();
      } catch {
        setNotice("Studio could not confirm the result. Retry to check the same request.");
      }
    });
  };

  return <Dialog>
    <DialogTrigger asChild>
      <button type="button" className="studio-action">
        {proposal ? "Review outline change" : active ? "Maintenance running" : status.due.length ? "Maintenance · Facts due" : "Maintenance"}
      </button>
    </DialogTrigger>
    <DialogContent className="studio-visual max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>Subject maintenance</DialogTitle>
        <DialogDescription>Compare the outline with accepted evidence and review facts due for a source check.</DialogDescription>
      </DialogHeader>
      {status.coverage && <p className="text-sm text-muted-foreground" role="status">
        Compared {status.coverage.compared} of {status.coverage.eligible} sections with saved evidence. Each pass samples one section.
      </p>}
      {change && proposal && <section className="space-y-2 break-words">
        <h3 className="font-medium capitalize">{change.operation} {status.topicName}
          {"name" in change ? ` → ${change.name}` : ` → ${status.destinationName ?? "subject root"}`}
        </h3>
        <p className="text-sm">{change.reason}</p>
        {status.pinApproval && <p className="text-sm">This change affects a pinned topic. Approve this change to allow it once.</p>}
        <ul className="flex flex-wrap gap-2 text-sm">
          {proposal.evidence.map((ref, index) => <li key={ref.evidenceId}>
            <Link className="underline" href={evidenceHref(ref.id, ref.revision, ref.evidenceId)}>Evidence {index + 1}</Link>
          </li>)}
        </ul>
        {status.canDecide && <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={pending} onClick={() => submit("approve")}>Approve change</Button>
          <button type="button" className="studio-action" disabled={pending} onClick={() => submit("dismiss")}>Dismiss</button>
        </div>}
      </section>}
      {status.due.length > 0 && <section className="space-y-2">
        <h3 className="font-medium">Facts due for review</h3>
        <ul className="divide-y">
          {status.due.map(fact => <li key={fact.id} className="py-2 text-sm">
            <Link className="break-words underline" href={fact.evidenceId ? evidenceHref(fact.id, fact.revision, fact.evidenceId) : `/studio/knowledge/subjects/${subjectId}?topic=${fact.topicId}`}>{fact.text}</Link>
            <p className="text-muted-foreground">{fact.checking ? "Source check queued."
              : fact.checked ? "Source checked. This fact still needs new supporting evidence."
              : fact.watch ? "A saved watch can check for new evidence."
              : "Review the saved evidence or add a current source."}</p>
          </li>)}
        </ul>
      </section>}
      {(notice || stateMessage) && <p className="text-sm" role="status">{notice || stateMessage}</p>}
      <div className="flex flex-wrap gap-2">
        {status.canDecide && !active && !proposal && <Button type="button" disabled={pending} onClick={() => submit("start")}>
          {pending ? "Starting…" : "Run maintenance"}
        </Button>}
        {active && <button type="button" className="studio-action" disabled={pending} onClick={() => transition(() => router.refresh())}>Refresh status</button>}
        {status.state === "applied" && <Link className="studio-action" href={subjectRecentChangesHref(subjectId)}>Open History</Link>}
      </div>
    </DialogContent>
  </Dialog>;
}
