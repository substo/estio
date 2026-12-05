"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Switch } from "@/components/ui/switch";
import { useKnowledgeRequestIds } from "../../../use-knowledge-request";
import { submitDiscoveryCommand } from "../../discovery-actions";

export function WeeklyDiscovery({ locationId, subjectId, enabled, canEdit }: {
  locationId: string; subjectId: string; enabled: boolean; canEdit: boolean;
}) {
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
    {canEdit ? <label className="flex min-h-11 items-center gap-2 text-sm">
      <Switch checked={enabled} disabled={pending} onCheckedChange={next => void toggle(next)} aria-label="Weekly source discovery" />
      {enabled ? "On" : "Off"}
    </label> : <p className="text-sm font-medium">{enabled ? "On" : "Off"}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
