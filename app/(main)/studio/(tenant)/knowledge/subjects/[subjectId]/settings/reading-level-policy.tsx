"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useKnowledgeRequestIds } from "../../../use-knowledge-request";
import { submitReadingLevelCommand } from "../../actions";

export function ReadingLevelPolicy({ locationId, subjectId, autoApply }: { locationId: string; subjectId: string; autoApply: boolean }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function change() {
    const key = JSON.stringify([subjectId, !autoApply]);
    setPending(true);
    setError("");
    try {
      const result = await submitReadingLevelCommand(locationId, { action: "policy", requestId: ids.idFor(key),
        kind: "topic", targetId: subjectId, input: { autoApply: !autoApply } });
      if (result.ok) { ids.complete(key); router.refresh(); }
      else setError(result.error);
    } catch {
      setError("The change could not be confirmed. Retry to check the same request.");
    } finally { setPending(false); }
  }
  return <div>
    <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={autoApply} disabled={pending}
      onChange={() => void change()} /> Apply reading level updates automatically for this subject</label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
