"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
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

  return <Dialog open={open} onOpenChange={next => {
    if (pending) return;
    if (next) setError(null);
    setOpen(next);
  }}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" size="sm" className="text-destructive" aria-label={`Delete ${name} forever`}>{purgeStarted ? "Retry deletion" : "Delete forever"}</Button>
    </DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
      <DialogHeader className="pr-6">
        <DialogTitle className="break-words">Delete “{name}” forever?</DialogTitle>
        <DialogDescription>
          {kind === "library"
            ? "This permanently removes the source, its stored files, and any scripts that moved to the Bin with it. Saved Knowledge excerpts and citations stay."
            : "This permanently removes the item and its stored files."} This cannot be undone.
        </DialogDescription>
      </DialogHeader>
      {kind === "library" && detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
        <Button type="button" variant="destructive" disabled={pending} onClick={confirm}>{pending ? "Deleting…" : "Delete forever"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
