"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { FormButton } from "@/components/form";
import type { MemoryRow } from "./memory-page";
import { canSend, type Change, type Choice } from "./memory-review";

const prose = "whitespace-pre-wrap [overflow-wrap:anywhere]";

function Original({ row }: { row: MemoryRow }) {
  return <div className="space-y-1 border-l-2 border-form-line pl-2">
    <p className="text-xs font-medium">Original feedback · #{row.position}</p>
    <p className={prose}>{row.text}</p>
    <p className="text-xs font-medium">Original reason</p>
    <p className={prose}>{row.reason}</p>
  </div>;
}

function Version({ label, value }: { label: string; value: Change["version"] }) {
  return <div className="min-w-0 space-y-2 rounded-md bg-form-surface p-2">
    <h6 className="font-semibold">{label} · Version {value.row.revision}</h6>
    <p className={prose}>{value.row.text}</p>
    <p className="text-xs font-medium">Reason</p>
    <p className={prose}>{value.row.reason}</p>
    <Original row={value.original} />
  </div>;
}

export function MemoryReviewForm({ id, change, edition, originals, busy, update, close, send }: {
  id: string;
  edition: string;
  change: Change;
  originals: MemoryRow[];
  busy: boolean;
  update: (next: Change) => void;
  close: () => void;
  send: (choice: Choice) => void;
}) {
  const { mode, version, active, source, text, reason } = change;
  const review = mode === "review";
  const kind = mode === "goal" || mode === "decision" ? mode : version.row.kind;
  const limit = useId();
  const first = useRef<HTMLTextAreaElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { (first.current ?? title.current)?.focus(); }, []);
  const action = active ? "Replace current " + kind : "Accept " + kind;
  return <div id={id} role="group" aria-labelledby={id + "-label"} className="mt-2 min-w-0 space-y-2 border-t border-form-line pt-2"
    onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.stopPropagation();
        close();
      }
    }}>
    <h5 id={id + "-label"} tabIndex={-1} ref={title} className="font-semibold">
      {review ? "Review " + kind : mode === "edit" ? "Edit " + kind : "Propose a " + kind}
    </h5>
    <p className="text-xs text-muted-foreground">{edition}</p>
    {review ? <>
      <div className="grid gap-2 sm:grid-cols-2">
        {active && <Version label="Current" value={active} />}
        <Version label="Proposed" value={version} />
      </div>
      <p>{active ? "Replacing makes the proposal current. Dismissing keeps the current " + kind + "."
        : "Accepting makes this the first current " + kind + ". Dismissing leaves it inactive."}</p>
    </> : <>
      {mode === "edit" && <>
        {originals.length > 1 && <label className="block space-y-1">
          <span>Feedback to cite on this page</span>
          <select className="fm-field block max-w-full" value={source.recordId} disabled={busy}
            onChange={event => update({ ...change, source: originals.find(r => r.recordId === event.target.value)! })}>
            {originals.map(row => <option key={row.recordId} value={row.recordId}>#{row.position} · {row.text.slice(0, 60)}</option>)}
          </select>
        </label>}
        <Original row={source} />
      </>}
      <p>{mode === "edit" && version.row.status === "draft" ? "This will replace the pending draft. " : ""}
        Guidance stays the same until you accept a proposal.</p>
      <label className="block space-y-1">
        <span>Proposed {kind}</span>
        <textarea className="fm-field block" ref={first} rows={3} value={text} required disabled={busy}
          aria-describedby={limit} onChange={event => update({ ...change, text: event.target.value })} />
      </label>
    </>}
    <label className="block space-y-1">
      <span>{review ? "Review reason" : "Proposal reason"}</span>
      <textarea className="fm-field block" rows={2} value={reason} required disabled={busy}
        aria-describedby={limit} onChange={event => update({ ...change, reason: event.target.value })} />
    </label>
    <p id={limit} className="text-xs text-muted-foreground">Use 1 to 4,000 characters in each field. Include more than spaces.</p>
    <div className="flex flex-wrap gap-2">
      {review ? <>
        <FormButton size="sm" variant="primary" disabled={busy || !canSend(change, "approve")} onClick={() => send("approve")}>{action}</FormButton>
        <FormButton size="sm" disabled={busy || !canSend(change, "dismiss")} onClick={() => send("dismiss")}>Dismiss proposal</FormButton>
      </> : <FormButton size="sm" variant="primary" disabled={busy || !canSend(change, "propose")} onClick={() => send("propose")}>Save proposal</FormButton>}
      <FormButton size="sm" variant="ghost" onClick={close}>Close {review ? "review" : "proposal"}</FormButton>
    </div>
  </div>;
}

export function SavedChange({ change, retry, check }: {
  change: Change;
  retry?: () => void;
  check?: () => void;
}) {
  const { mode, version, intent } = change;
  const action = intent?.command.action;
  return <div className="space-y-2">
    {intent && <p role="alert">DearBuild couldn’t confirm your {action === "draft" || action === "edit" ? "proposal" : "review"}.
      {" "}{retry ? "Check the history or retry the exact request." : "Check the history for the submitted change."}</p>}
    <details open={!!intent}>
      <summary className="cursor-pointer font-medium">{intent ? "Submitted" : "Unsent"} {mode === "review" ? "review" : "proposal"} · #{version.row.position}</summary>
      {intent && <p>{action === "accept" ? "Accept" : action === "dismiss" ? "Dismiss" : action === "supersede" ? "Replace" : "Propose"} {mode === "goal" || mode === "decision" ? mode : version.row.kind}</p>}
      <p className={prose}>{mode === "review" ? version.row.text : change.text}</p>
      <p className={prose}>{change.reason}</p>
      {!intent && <p>Reopen the same version to continue. If it changed, copy your words into a new proposal or review.</p>}
    </details>
    <div className="flex flex-wrap gap-2">
      {retry && <FormButton size="sm" onClick={retry}>Retry same {mode === "review" ? "review" : "proposal"}</FormButton>}
      {check && <FormButton size="sm" variant="ghost" onClick={check}>Check history</FormButton>}
    </div>
  </div>;
}
