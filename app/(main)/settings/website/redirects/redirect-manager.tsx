"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { RedirectRule } from "@/lib/website-redirects/policy";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { manageWebsiteRedirectAction } from "./actions";

type Row = RedirectRule & { id: string };
type DialogState = { kind: "save"; row?: Row } | { kind: "delete"; row: Row };

function EditRedirect({ row, locationId, close, restoreFocus }: {
  row?: Row; locationId: string; close: () => void; restoreFocus: (event: Event) => void;
}) {
  const [state, action, pending] = useActionState(manageWebsiteRedirectAction, {});
  const [source, setSource] = useState(row?.source ?? "");
  const [destination, setDestination] = useState(row?.destination ?? "");
  const [status, setStatus] = useState(row?.status ?? 301);
  const [enabled, setEnabled] = useState(row?.enabled ?? true);
  useEffect(() => { if (state.saved) close(); }, [state.saved, close]);

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent onCloseAutoFocus={restoreFocus} className="max-h-[90dvh] w-[calc(100%_-_2rem)] overflow-y-auto rounded-lg">
      <DialogTitle>{row ? "Edit redirect" : "Add redirect"}</DialogTitle>
      <DialogDescription>Enter the old path and where visitors should go.</DialogDescription>
      <form action={action} className="grid gap-4">
        <input type="hidden" name="locationId" value={locationId} />
        <input type="hidden" name="kind" value="save" />
        {row && <input type="hidden" name="id" value={row.id} />}
        <label className="grid gap-1">Source path
          <input className="fm-field" name="source" placeholder="/old-page" value={source}
            onChange={event => setSource(event.target.value)} required maxLength={512} />
        </label>
        <label className="grid gap-1">Destination
          <input className="fm-field" name="destination" placeholder="/new-page or https://example.com/new-page"
            value={destination} onChange={event => setDestination(event.target.value)} required maxLength={2048} />
        </label>
        <label className="grid gap-1">Status
          <select className="fm-field" name="status" value={status} onChange={event => setStatus(Number(event.target.value))}>
            <option value="301">301 Permanent</option>
            <option value="302">302 Temporary</option>
          </select>
        </label>
        <label className="flex items-center gap-2"><input type="checkbox" name="enabled" checked={enabled} onChange={event => setEnabled(event.target.checked)} /> Enabled</label>
        {state.error && <p role="alert" className="fm-note">{state.error}</p>}
        <div className="flex flex-wrap justify-end gap-3">
          <DialogClose asChild><button type="button" className="fm-btn">Cancel</button></DialogClose>
          <button type="submit" className="fm-btn fm-btn--primary" disabled={pending}>Save redirect</button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function DeleteRedirect({ row, locationId, close, restoreFocus }: {
  row: Row; locationId: string; close: () => void; restoreFocus: (event: Event) => void;
}) {
  const [state, action, pending] = useActionState(manageWebsiteRedirectAction, {});
  useEffect(() => { if (state.saved) close(); }, [state.saved, close]);

  return <AlertDialog open onOpenChange={open => { if (!open) close(); }}>
    <AlertDialogContent onCloseAutoFocus={restoreFocus} className="max-h-[90dvh] w-[calc(100%_-_2rem)] overflow-y-auto rounded-lg">
      <AlertDialogTitle>Delete redirect</AlertDialogTitle>
      <AlertDialogDescription className="break-all">Visitors to {row.source} will no longer be sent to {row.destination}.</AlertDialogDescription>
      <form action={action} className="grid gap-4">
        <input type="hidden" name="locationId" value={locationId} />
        <input type="hidden" name="kind" value="delete" />
        <input type="hidden" name="id" value={row.id} />
        {state.error && <p role="alert" className="fm-note">{state.error}</p>}
        <div className="flex flex-wrap justify-end gap-3">
          <AlertDialogCancel asChild><button type="button" className="fm-btn">Cancel</button></AlertDialogCancel>
          <button type="submit" className="fm-btn fm-btn--danger" disabled={pending}>Delete redirect</button>
        </div>
      </form>
    </AlertDialogContent>
  </AlertDialog>;
}

function RedirectToggle({ row, locationId }: { row: Row; locationId: string }) {
  const [state, action, pending] = useActionState(manageWebsiteRedirectAction, {});
  return <form action={action}>
    <input type="hidden" name="locationId" value={locationId} />
    <input type="hidden" name="id" value={row.id} />
    <input type="hidden" name="kind" value="set-enabled" />
    <input type="hidden" name="enabled" value={String(!row.enabled)} />
    <button className="fm-btn" disabled={pending} aria-label={`${row.enabled ? "Disable" : "Enable"} redirect from ${row.source}`}>
      {row.enabled ? "Disable" : "Enable"}
    </button>
    {state.error && <p role="alert" className="fm-note">{state.error}</p>}
  </form>;
}

export function RedirectManager({ locationId, canManage, redirects }: { locationId: string; canManage: boolean; redirects: Row[] }) {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function openDialog(button: HTMLButtonElement, next: DialogState) {
    trigger.current = button;
    setDialog(next);
  }
  function restoreFocus(event: Event) {
    event.preventDefault();
    (trigger.current?.isConnected ? trigger.current : addButton.current)?.focus();
  }
  return <section aria-labelledby="redirects-title" className="grid gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="redirects-title" className="fm-title fm-title--compact">Redirects</h2>
      {canManage && <button ref={addButton} className="fm-btn fm-btn--primary" onClick={event => openDialog(event.currentTarget, { kind: "save" })}>Add redirect</button>}
    </div>
    {!canManage && <p className="fm-note">Only Location admins can manage redirects.</p>}
    {redirects.length === 0 ? <p className="fm-note">No redirects yet.</p> : <ul className="grid gap-3" role="list">
      {redirects.map(row => <li key={row.id} className="fm-panel grid gap-3 p-4">
        <dl className="grid gap-2 sm:grid-cols-2">
          <div className="min-w-0"><dt className="fm-meta">Source</dt><dd className="break-all">{row.source}</dd></div>
          <div className="min-w-0"><dt className="fm-meta">Destination</dt><dd className="break-all">{row.destination}</dd></div>
          <div><dt className="fm-meta">Status</dt><dd>{row.status} {row.status === 301 ? "Permanent" : "Temporary"}</dd></div>
          <div><dt className="fm-meta">State</dt><dd>{row.enabled ? "Enabled" : "Disabled"}</dd></div>
        </dl>
        {canManage && <div className="flex flex-wrap gap-2">
          <button className="fm-btn" aria-label={`Edit redirect from ${row.source}`} onClick={event => openDialog(event.currentTarget, { kind: "save", row })}>Edit</button>
          <RedirectToggle key={String(row.enabled)} row={row} locationId={locationId} />
          <button className="fm-btn" aria-label={`Delete redirect from ${row.source}`} onClick={event => openDialog(event.currentTarget, { kind: "delete", row })}>Delete</button>
        </div>}
      </li>)}
    </ul>}
    {dialog?.kind === "save" && <EditRedirect row={dialog.row} locationId={locationId}
      close={() => setDialog(null)} restoreFocus={restoreFocus} />}
    {dialog?.kind === "delete" && <DeleteRedirect row={dialog.row} locationId={locationId}
      close={() => setDialog(null)} restoreFocus={restoreFocus} />}
  </section>;
}
