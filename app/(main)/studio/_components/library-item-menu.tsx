"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, MoreHorizontal, Trash2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { archiveLibraryItemAction } from "../(tenant)/library/item-actions";
import { LibraryDeleteDialog } from "./library-delete-dialog";

/** The "…" menu of a Library item: archive (hide, reversible) or delete (preview, then the Bin). */
export function LibraryItemMenu({ locationId, recordId, title, archived, afterDelete, className = "" }: {
  locationId: string; recordId: string; title: string; archived: boolean; afterDelete?: string; className?: string;
}) {
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toggleArchive = () => start(async () => {
    setError(null);
    const result = await archiveLibraryItemAction(locationId, recordId, !archived);
    if (!result.ok) { setError(result.error); return; }
    router.refresh();
  });
  return <span className={`relative inline-flex ${className}`}>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button ref={trigger} type="button" disabled={pending} aria-label={`Actions for ${title}`} className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60">
          <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onSelect={toggleArchive}>{archived ? <ArchiveRestore aria-hidden="true" className="mr-2 h-4 w-4" /> : <Archive aria-hidden="true" className="mr-2 h-4 w-4" />}{archived ? "Unarchive" : "Archive"}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleting(true)}><Trash2 aria-hidden="true" className="mr-2 h-4 w-4" />Delete…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {error ? <span role="alert" className="absolute right-0 top-10 z-10 w-56 rounded-md border bg-background p-2 text-xs text-destructive shadow">{error}</span> : null}
    <LibraryDeleteDialog locationId={locationId} recordId={recordId} title={title} open={deleting} onOpenChange={setDeleting} afterDelete={afterDelete} returnFocus={() => trigger.current?.focus()} />
  </span>;
}
