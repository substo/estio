"use client";

import { useActionState, useState } from "react";
import { FormButton } from "@/components/form/button";
import { automationBounds, recommendedAutomationPacing, type AutomationConfig, type PlatformPacing } from "@/lib/studio/automation-policy";
import { SettingsRow } from "../_components/settings-ui";
import { saveAutomationAction } from "./actions";

const fields = [
  { key: "commentsPerHour", label: "Manual Fetch comments", unit: "jobs per hour", bounds: automationBounds.jobsPerHour },
  { key: "backgroundPerHour", label: "Background and import", unit: "jobs per hour", bounds: automationBounds.jobsPerHour },
  { key: "mediaPerHour", label: "Transcription and Fetch details", unit: "jobs per hour", bounds: automationBounds.jobsPerHour },
  { key: "minIntervalSeconds", label: "Minimum interval", unit: "seconds", bounds: automationBounds.intervalSeconds },
  { key: "maxIntervalSeconds", label: "Maximum interval", unit: "seconds", bounds: automationBounds.intervalSeconds },
] as const satisfies readonly { key: keyof PlatformPacing; label: string; unit: string; bounds: { min: number; max: number } }[];

function PacingFields({ scope, pacing, canEdit }: { scope: "defaults" | "youtube"; pacing: PlatformPacing; canEdit: boolean }) {
  return fields.map(({ key, label, unit, bounds }) => {
    const name = `${scope}.${key}`;
    const optional = key === "commentsPerHour";
    return <SettingsRow key={key} label={label} htmlFor={canEdit ? name : undefined}
      help={<span id={`${name}-help`}>{optional ? "Leave blank to turn the cap off." : `Recommended ${recommendedAutomationPacing[key]} ${unit}.`}{canEdit ? ` Range ${bounds.min}–${bounds.max}.` : ""}</span>}>
      {canEdit ? <div className="w-28 max-w-full"><input id={name} name={name} className="fm-field" type="number" step={1} required={!optional}
        min={bounds.min} max={bounds.max} defaultValue={pacing[key] ?? ""} aria-describedby={`${name}-help`} /></div>
        : <span className="fm-body">{pacing[key] === null ? "Off" : `${pacing[key]} ${unit}`}</span>}
    </SettingsRow>;
  });
}

function YoutubeOverride({ defaults, youtube, canEdit, pending }: {
  defaults: PlatformPacing; youtube: PlatformPacing | null; canEdit: boolean; pending: boolean;
}) {
  const [enabled, setEnabled] = useState(Boolean(youtube));
  if (!canEdit && !youtube) return null;
  return <fieldset disabled={pending} className="grid min-w-0 gap-2">
    <legend>YouTube override</legend>
    {canEdit ? <label className="fm-body"><input type="checkbox" name="youtubeOverride" checked={enabled}
      onChange={event => setEnabled(event.target.checked)} /> Use a YouTube override</label> : null}
    <fieldset hidden={!enabled} disabled={!enabled} className="min-w-0">
      <legend className="sr-only">YouTube limits</legend>
      <PacingFields scope="youtube" pacing={youtube ?? defaults} canEdit={canEdit} />
    </fieldset>
  </fieldset>;
}

export function PacingForm({ locationId, config, canEdit }: { locationId: string; config: AutomationConfig; canEdit: boolean }) {
  const [state, action, pending] = useActionState(saveAutomationAction, {});
  const { defaults, youtube } = config.value;
  return <form action={action} className="grid gap-3">
    <input type="hidden" name="locationId" value={locationId} />
    <input type="hidden" name="version" value={config.version} />
    <input type="hidden" name="schemaVersion" value="2" />
    <fieldset key={config.version} disabled={pending} className="grid min-w-0 gap-2">
      <legend>Default limits</legend>
      <PacingFields scope="defaults" pacing={defaults} canEdit={canEdit} />
    </fieldset>
    <YoutubeOverride key={config.version} defaults={defaults} youtube={youtube} canEdit={canEdit} pending={pending} />
    {canEdit ? <div className="flex flex-wrap gap-2">
      <FormButton type="submit" name="intent" value="save" variant="primary" loading={pending}>Save limits</FormButton>
      <FormButton type="submit" name="intent" value="reset" formNoValidate disabled={pending}>Reset to recommended</FormButton>
    </div> : null}
    {pending ? <p role="status" className="fm-meta">Saving…</p> : null}
    {state.error && !pending ? <p role="alert" className="fm-body">{state.error}</p> : null}
    {state.message && !pending ? <p role="status" className="fm-meta">{state.message}</p> : null}
  </form>;
}
