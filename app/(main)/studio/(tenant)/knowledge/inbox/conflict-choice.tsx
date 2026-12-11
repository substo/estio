"use client";

import { useId } from "react";
import type { KnowledgeUpdateEdits } from "@/lib/studio/knowledge-base";

type Winner = NonNullable<KnowledgeUpdateEdits["winner"]>;

export function ConflictChoice({ winner, onChange, disabled }: { winner?: Winner; onChange: (value: Winner) => void; disabled: boolean }) {
  const id = useId();
  return <fieldset className="space-y-1" disabled={disabled}>
    <legend className="text-sm font-medium">Which takeaway should be preferred?</legend>
    <div className="flex flex-wrap gap-x-4">
      {([["target", "Existing statement"], ["proposed", "Proposed statement"]] as const).map(([value, label]) =>
        <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input type="radio" name={id} value={value} checked={winner === value} onChange={() => onChange(value)} className="size-4 accent-primary" /> {label}
        </label>)}
    </div>
  </fieldset>;
}
