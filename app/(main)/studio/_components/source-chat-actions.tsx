"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { OutlineTakeaway, TriageMap, TriageState } from "@/lib/studio/knowledge-outline";
import { useStudioCommand } from "./use-studio-command";

export function SourceChatActions({ children, outline }: {
  children?: ReactNode;
  outline?: { id: string; takeaways: Array<Pick<OutlineTakeaway, "key" | "statement">>; triage: TriageMap };
}) {
  const router = useRouter();
  const command = useStudioCommand("/studio/knowledge/extractions/api");
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [attempted, setAttempted] = useState<TriageState>("clear");
  const state = outline?.triage[selected];
  if (!children && !outline) return null;

  async function decide(next: TriageState) {
    if (!outline || !outline.takeaways.some(item => item.key === selected)) return;
    setNotice("");
    setAttempted(next);
    const result = await command.run({ action: "triage", requestId: crypto.randomUUID(), outlineId: outline.id, nodeKey: selected, state: next });
    if (result?.ok) {
      setNotice(next === "kept" ? "Takeaway kept privately." : next === "hidden" ? "Takeaway skipped privately." : "Takeaway restored to review.");
      router.refresh();
    }
  }

  return <details className="space-y-3 rounded-lg border px-3 open:pb-3">
    <summary className="min-h-11 cursor-pointer py-3 font-medium">Record actions</summary>
    {children}
    {outline?.takeaways.length ? <div className="space-y-2 border-t pt-3">
      <label className="grid gap-1.5 font-medium">
        Review a takeaway
        <select value={selected} onChange={event => { setSelected(event.target.value); setNotice(""); }}
          disabled={command.pending || command.retry} className="min-h-11 w-full min-w-0 rounded-md border bg-background px-2">
          <option value="">Choose a takeaway</option>
          {outline.takeaways.map(item => <option key={item.key} value={item.key}>{item.statement}</option>)}
        </select>
      </label>
      {command.retry ? <Button type="button" variant="outline" className="min-h-11" disabled={command.pending} onClick={() => void decide(attempted)}>Retry review</Button> : selected && <div className="flex flex-wrap gap-2">
        {state === "hidden" ? <Button variant="outline" type="button" className="min-h-11" disabled={command.pending} onClick={() => void decide("clear")}>Restore</Button> : <>
          <Button variant={state === "kept" ? "secondary" : "outline"} type="button" className="min-h-11" aria-pressed={state === "kept"}
            disabled={command.pending} onClick={() => void decide(state === "kept" ? "clear" : "kept")}>{state === "kept" ? "Kept" : "Keep"}</Button>
          <Button variant="ghost" type="button" className="min-h-11" disabled={command.pending} onClick={() => void decide("hidden")}>Skip</Button>
        </>}
      </div>}
      {notice && <p role="status" className="text-muted-foreground">{notice}</p>}
      {command.error && <p role="alert" className="text-destructive">{command.error}</p>}
    </div> : null}
  </details>;
}
