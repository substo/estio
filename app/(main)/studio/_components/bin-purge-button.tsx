"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import type { BinKind } from "@/lib/studio/bin-policy";
import { deleteFromBinForeverAction } from "../bin-actions";

export function BinPurgeButton({ locationId, kind, id, name, detail, purgeStarted }: {
  locationId: string; kind: BinKind; id: string; name: string; detail: string | number | null; purgeStarted: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function confirm() {
    setError(null);
    start(async () => {
      try {
        const result = await deleteFromBinForeverAction(locationId, kind, id);
        if (!result.ok) { setError(result.error); return; }
        setOpen(false);
        router.refresh();
      } catch {
        setError("Studio could not finish permanent deletion. Try again.");
      }
    });
  }

  return <>
    <FormButton variant="danger" size="sm" aria-haspopup="dialog" aria-label={`Delete ${name} forever`} onClick={() => { setError(null); setOpen(true); }}>{purgeStarted ? "Retry deletion" : "Delete forever"}</FormButton>
    <FormDialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }} title={`Delete “${name}” forever?`}
      description={<>{kind === "library"
        ? "This permanently removes the source, its stored files, and any scripts that moved to the Bin with it. Saved Knowledge excerpts and citations stay."
        : "This permanently removes the item and its stored files."} This cannot be undone.</>}
      actions={<>
        <FormButton variant="ghost" disabled={pending} onClick={() => setOpen(false)}>Cancel</FormButton>
        <FormButton variant="danger" loading={pending} onClick={confirm}>{pending ? "Deleting…" : "Delete forever"}</FormButton>
      </>}>
      {kind === "library" && detail ? <p className="fm-meta">{detail}</p> : null}
      {error ? <p role="alert" className="fm-note">{error}</p> : null}
    </FormDialog>
  </>;
}
