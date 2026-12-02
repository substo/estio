"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitDiscoveryCommand } from "../discovery-actions";

export function DiscoveryMenu({ locationId, subjectId, enabled }: { locationId: string; subjectId: string; enabled: boolean }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function toggle(next: boolean) {
    if (pending) return;
    const key = String(next);
    setPending(true);
    setError("");
    try {
      const result = await submitDiscoveryCommand(locationId, subjectId, { action: "weekly", enabled: next, requestId: ids.idFor(key) });
      if (!result.ok) setError(result.error);
      else {
        ids.complete(key);
        router.refresh();
      }
    } catch { setError("The setting could not be confirmed. Try again."); }
    finally { setPending(false); }
  }
  return <div>
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="icon" className="min-h-11 min-w-11" aria-label="Subject options"><Ellipsis /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href={`/studio/knowledge/subjects/${subjectId}/setup`}>Set up with the agent</Link></DropdownMenuItem>
        <DropdownMenuCheckboxItem checked={enabled} disabled={pending} onCheckedChange={next => void toggle(next)}>Weekly source discovery</DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {error && <p role="alert" className="mt-1 text-sm text-destructive">{error}</p>}
  </div>;
}
