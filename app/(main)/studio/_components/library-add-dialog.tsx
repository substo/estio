"use client";

import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import { LibraryImportForm } from "./library-import-form";

export function LibraryAddDialog({ locationId, empty = false, libraryPlacement }: {
  locationId: string;
  empty?: boolean;
  libraryPlacement?: "studio.library.add-source" | "studio.library.add-source-empty";
}) {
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
  return <FormDialog open={open} onOpenChange={change} title="Add a source" description="Paste a video, post or channel URL, or choose a platform for an @handle." initialFocus={input}
    trigger={<FormButton variant={empty ? "secondary" : "primary"} icon={<Plus aria-hidden="true" />}
      data-dearbuild-placement={libraryPlacement} data-dearbuild-placement-version={libraryPlacement ? "1" : undefined}>
      {empty ? "Add your first source" : "Add source"}
    </FormButton>}>
    <LibraryImportForm locationId={locationId} inputRef={input} deferRefresh={refresh => { if (isOpen.current) refreshAfterClose.current = refresh; else refresh(); }} />
  </FormDialog>;
}
