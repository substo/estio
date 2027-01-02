"use client";
import { useActionState } from "react";
import { formButtonClass } from "@/components/form/button";
import { finishes, type Finish } from "@/lib/studio/voices/takes";
import { setVoiceFinishAction } from "../actions";

export function VoiceDefaults({ locationId, initial, canManage }: {locationId: string; initial: Finish; canManage: boolean}) {
  const [message, save, pending] = useActionState(setVoiceFinishAction.bind(null, locationId), "");
  return <form action={save} className="space-y-2">
    <label className="block text-sm font-medium">Default for new recordings
      <select name="finish" className="mt-1 block min-h-11 w-full rounded-md border bg-background px-2" defaultValue={initial} disabled={!canManage || pending}>
        {(["restore", "level", "original"] as const).map(f => <option key={f} value={f}>{finishes[f]}</option>)}
      </select>
    </label>
    {canManage && <button className={formButtonClass({variant:"primary"})} disabled={pending}>{pending ? "Saving…" : "Save default"}</button>}
    <span role="status" className="fm-meta pl-2">{message}</span>
  </form>;
}
