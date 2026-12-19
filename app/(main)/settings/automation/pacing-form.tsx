"use client";

import { useActionState } from "react";
import { FormButton } from "@/components/form/button";
import { automationBounds, recommendedYoutubePacing, type AutomationConfig, type PlatformPacing } from "@/lib/studio/automation-policy";
import { SettingsRow } from "../_components/settings-ui";
import { saveAutomationAction } from "./actions";

const fields = [
  { key: "commentsPerHour", label: "Fetch comments", unit: "jobs per hour", bounds: automationBounds.jobsPerHour },
  { key: "mediaPerHour", label: "Transcription and Fetch details", unit: "jobs per hour", bounds: automationBounds.jobsPerHour },
  { key: "spacingSeconds", label: "Minimum time between jobs", unit: "seconds", bounds: automationBounds.spacingSeconds },
] as const satisfies readonly { key: keyof PlatformPacing; label: string; unit: string; bounds: { min: number; max: number } }[];

export function PacingForm({ locationId, config, canEdit }: { locationId: string; config: AutomationConfig; canEdit: boolean }) {
  const [state, action, pending] = useActionState(saveAutomationAction, {});
  const pacing = config.value.youtube ?? recommendedYoutubePacing;
  return <form action={action} className="grid gap-3">
    <input type="hidden" name="locationId" value={locationId} />
    <input type="hidden" name="version" value={config.version} />
    <fieldset key={config.version} disabled={pending} className="grid min-w-0 gap-2">
      <legend className="sr-only">YouTube limits</legend>
      {fields.map(({ key, label, unit, bounds }) => (
        <SettingsRow key={key} label={label} htmlFor={canEdit ? key : undefined}
          help={<span id={`${key}-help`}>Recommended {recommendedYoutubePacing[key]} {unit}.{canEdit ? ` Range ${bounds.min}–${bounds.max}.` : ""}</span>}>
          {canEdit ? <div className="w-28 max-w-full"><input id={key} name={key} className="fm-field" type="number" step={1} required
            min={bounds.min} max={bounds.max} defaultValue={pacing[key]} aria-describedby={`${key}-help`} /></div>
            : <span className="fm-body">{pacing[key]} {unit}</span>}
        </SettingsRow>
      ))}
    </fieldset>
    {canEdit ? <div className="flex flex-wrap gap-2">
      <FormButton type="submit" name="intent" value="save" variant="primary" loading={pending}>Save custom limits</FormButton>
      {config.value.youtube ? <FormButton type="submit" name="intent" value="reset" formNoValidate disabled={pending}>Reset to recommended</FormButton> : null}
    </div> : null}
    {pending ? <p role="status" className="fm-meta">Saving…</p> : null}
    {state.error && !pending ? <p role="alert" className="fm-body">{state.error}</p> : null}
    {state.message && !pending ? <p role="status" className="fm-meta">{state.message}</p> : null}
  </form>;
}
