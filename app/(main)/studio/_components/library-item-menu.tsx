"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { archiveLibraryItemAction } from "../(tenant)/library/item-actions";
import { KnowledgeErasureControl } from "./knowledge-erasure-control";
import { LibraryDeleteDialog } from "./library-delete-dialog";

/** Archive and Delete stay visible on every card and detail page (owner decision). */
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
    try {
      const result = await archiveLibraryItemAction(locationId, recordId, !archived);
      if (!result.ok) { setError(result.error); return; }
      router.refresh();
    } catch {
      setError("Studio could not update this source. Refresh the Library to check its status.");
    }
  });
  return <span className={`inline-flex max-w-full flex-wrap items-center justify-end ${error ? "w-full" : ""} ${className}`}>
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <FormButton variant="ghost" size="icon" disabled={pending} aria-label={`${archived ? "Unarchive" : "Archive"} ${title}`} onClick={toggleArchive}
            icon={archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />} />
        </TooltipTrigger>
        <TooltipContent>{archived ? "Unarchive" : "Archive"}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <FormButton ref={trigger} variant="ghost" size="icon" disabled={pending} aria-label={`Delete ${title}`} onClick={() => setDeleting(true)} icon={<Trash2 aria-hidden="true" />} />
        </TooltipTrigger>
        <TooltipContent>Delete</TooltipContent>
      </Tooltip>
    </TooltipProvider>
    <KnowledgeErasureControl locationId={locationId} kind="library" originalId={recordId} name={title} compact />
    {error ? <span role="alert" className="fm-note w-full [overflow-wrap:anywhere]">{error}</span> : null}
    <LibraryDeleteDialog locationId={locationId} recordId={recordId} title={title} open={deleting} onOpenChange={setDeleting} afterDelete={afterDelete} returnFocus={() => trigger.current?.focus()} />
  </span>;
}
