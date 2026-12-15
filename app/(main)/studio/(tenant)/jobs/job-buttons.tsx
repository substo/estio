"use client";
import { useActionState, useRef, useState, useTransition } from "react";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import { authorizePasteBudgetAction, jobAction, workerCheckAction } from "./actions";

export function JobActionButton({ locationId, jobId, action, label }: { locationId: string; jobId: string; action: "retry" | "cancel"; label?: string }) {
  const [state, run, pending] = useActionState(jobAction.bind(null, locationId, jobId, action), {});
  return <form action={run} style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
    <FormButton type="submit" size="sm" variant={action === "retry" ? "secondary" : "ghost"} loading={pending}>{label ?? (action === "retry" ? "Retry" : "Cancel job")}</FormButton>
    {state.error ? <span role="alert" className="fm-note">{state.error}</span> : null}
  </form>;
}

export function WorkerCheckButton({ locationId }: { locationId: string }) {
  const [state, run, pending] = useActionState(workerCheckAction.bind(null, locationId), {});
  return <form action={run} style={{ display: "grid", gap: "0.5rem", justifyItems: "start" }}>
    <FormButton type="submit" size="sm" loading={pending}>{pending ? "Queuing…" : "Run worker check"}</FormButton>
    {state.error ? <p role="alert" className="fm-note">{state.error}</p> : state.saved ? <p role="status" className="fm-meta">{state.saved}</p> : null}
  </form>;
}


export function AuthorizePasteBudgetButton({ locationId, jobId }: { locationId: string; jobId: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const requestId = useRef<string | null>(null);
  const authorize = () => start(async () => {
    requestId.current ??= crypto.randomUUID();
    const result = await authorizePasteBudgetAction(locationId, jobId, requestId.current);
    if (result.error) { setError(result.error); return; }
    setOpen(false);
  });
  return <>
    <FormButton size="sm" aria-haspopup="dialog" onClick={() => { setError(undefined); setOpen(true); }}>Authorize more learning</FormButton>
    <FormDialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }} title="Authorize a new Knowledge allowance?"
      description="Resume from the next unsaved section. Allow up to 8 hours of active work and 12 million tokens on an eligible Mac subscription. This gives no permission to spend on the API."
      actions={<>
        <FormButton variant="ghost" disabled={pending} onClick={() => setOpen(false)}>Cancel</FormButton>
        <FormButton variant="primary" loading={pending} onClick={authorize}>{pending ? "Authorizing…" : "Authorize and resume"}</FormButton>
      </>}>
      {error ? <p role="alert" className="fm-note">{error}</p> : null}
    </FormDialog>
  </>;
}
