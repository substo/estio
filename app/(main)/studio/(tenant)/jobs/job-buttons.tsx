"use client";
import { useActionState, useRef, useState, useTransition } from "react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { authorizePasteBudgetAction, jobAction, workerCheckAction } from "./actions";

export function JobActionButton({ locationId, jobId, action, label }: { locationId: string; jobId: string; action: "retry" | "cancel"; label?: string }) {
  const [state, run, pending] = useActionState(jobAction.bind(null, locationId, jobId, action), {});
  return <form action={run} className="inline">
    <button disabled={pending} className="text-sm text-primary hover:underline disabled:opacity-50">{label ?? (action === "retry" ? "Retry" : "Cancel")}</button>
    {state.error ? <span role="alert" className="ml-2 text-sm text-destructive">{state.error}</span> : null}
  </form>;
}

export function WorkerCheckButton({ locationId }: { locationId: string }) {
  const [state, run, pending] = useActionState(workerCheckAction.bind(null, locationId), {});
  return <form action={run} className="space-y-2">
    <button disabled={pending} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">{pending ? "Queuing…" : "Run worker check"}</button>
    {state.error ? <p role="alert" className="text-sm text-destructive">{state.error}</p> : state.saved ? <p role="status" className="text-sm text-muted-foreground">{state.saved}</p> : null}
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
  return <AlertDialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }}>
    <AlertDialogTrigger asChild>
      <button type="button" className="text-sm text-primary hover:underline">Authorize more learning</button>
    </AlertDialogTrigger>
    <AlertDialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
      <AlertDialogHeader>
        <AlertDialogTitle>Authorize a new Knowledge allowance?</AlertDialogTitle>
        <AlertDialogDescription>
          Resume from the next unsaved section. Allow up to 8 hours of active work and 12 million tokens on an eligible Mac subscription.
          This action gives no API spending permission.
        </AlertDialogDescription>
      </AlertDialogHeader>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
        <Button type="button" disabled={pending} onClick={authorize}>{pending ? "Authorizing…" : "Authorize and resume"}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
