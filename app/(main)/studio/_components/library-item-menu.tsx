"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { archiveLibraryItemAction } from "../(tenant)/library/item-actions";
import { KnowledgeErasureControl } from "./knowledge-erasure-control";
import { LibraryDeleteDialog } from "./library-delete-dialog";

export function LibraryItemActions({ locationId, recordId, title, archived, afterDelete, className = "" }: {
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
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" size="icon" variant="ghost" disabled={pending} aria-label={`${archived ? "Unarchive" : "Archive"} ${title}`} onClick={toggleArchive} className="size-11 text-muted-foreground sm:size-9">
            {archived ? <ArchiveRestore aria-hidden="true" className="size-4" /> : <Archive aria-hidden="true" className="size-4" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{archived ? "Unarchive" : "Archive"}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button ref={trigger} type="button" size="icon" variant="ghost" disabled={pending} aria-label={`Delete ${title}`} onClick={() => setDeleting(true)} className="size-11 text-muted-foreground hover:text-destructive sm:size-9">
            <Trash2 aria-hidden="true" className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Delete</TooltipContent>
      </Tooltip>
    </TooltipProvider>
    <KnowledgeErasureControl locationId={locationId} kind="library" originalId={recordId} name={title} compact />
    {error ? <span role="alert" className="absolute right-0 top-10 z-10 w-56 rounded-md border bg-background p-2 text-xs text-destructive shadow">{error}</span> : null}
    <LibraryDeleteDialog locationId={locationId} recordId={recordId} title={title} open={deleting} onOpenChange={setDeleting} afterDelete={afterDelete} returnFocus={() => trigger.current?.focus()} />
  </span>;
}
