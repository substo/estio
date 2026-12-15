"use client";

import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import { LibraryImportForm } from "./library-import-form";

export function LibraryAddDialog({ locationId, empty = false }: { locationId: string; empty?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const isOpen = useRef(false);
  const refreshAfterClose = useRef<(() => void) | null>(null);
  const change = (next: boolean) => {
    isOpen.current = next;
    setOpen(next);
    if (next) return;
    const refresh = refreshAfterClose.current;
    refreshAfterClose.current = null;
    refresh?.();
  };
  return <>
    <FormButton variant="primary" size="sm" aria-haspopup="dialog" aria-expanded={open} data-state={open ? "open" : "closed"} icon={<Plus aria-hidden="true" />} onClick={() => change(true)}>
      {empty ? "Add your first source" : "Add source"}
    </FormButton>
    <FormDialog open={open} onOpenChange={change} title="Add a source" description="Paste a video, post or channel URL, or choose a platform for an @handle." initialFocus={input}>
      <LibraryImportForm locationId={locationId} inputRef={input} deferRefresh={refresh => { if (isOpen.current) refreshAfterClose.current = refresh; else refresh(); }} />
    </FormDialog>
  </>;
}
