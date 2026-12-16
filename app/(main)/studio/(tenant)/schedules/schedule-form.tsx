"use client";
import { useActionState, useState } from "react";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";
import { schedulePresets, scheduleTimeZone } from "@/lib/studio/schedule-policy";
import type { StudioSchedule } from "@/lib/studio/schedules";
import { saveScheduleAction } from "./actions";

/** Daily times run in the zone saved on the schedule. Saving uses the Location's zone, or the fallback zone when the Location has none. */
export function ScheduleForm({ locationId, id, schedule, locationTimeZone }: { locationId: string; id: string; schedule?: StudioSchedule; locationTimeZone?: string | null }) {
  const [state, action, pending] = useActionState(saveScheduleAction.bind(null, locationId, id, schedule?.version ?? 0), {});
  const [preset, setPreset] = useState(schedule?.preset_id ?? "idea-review");
  const [focus, setFocus] = useState(schedule?.focus ?? "");
  const [interval, setInterval] = useState(String(schedule?.interval_hours ?? 24));
  const [time, setTime] = useState(schedule?.daily_time?.slice(0, 5) ?? "09:00");
  const zone = scheduleTimeZone(locationTimeZone);
  return <form action={action} style={{ display: "grid", gap: "1rem" }} aria-label={schedule ? "Edit schedule draft" : "New schedule draft"}>
    <Field label="Workflow"><select name="presetId" value={preset} onChange={event => setPreset(event.target.value as typeof preset)} className="fm-field">
      {Object.entries(schedulePresets).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></Field>
    <Field label="Focus (optional)"><input name="query" maxLength={160} value={focus} onChange={event => setFocus(event.target.value)} className="fm-field" /></Field>
    <Field label="Repeat"><select name="intervalHours" value={interval} onChange={event => setInterval(event.target.value)} className="fm-field">
      <option value="24">Daily at the chosen time</option><option value="168">Every seven days after a run</option>
    </select></Field>
    <Field label="Daily time" hint="Applies to the daily option. The seven-day option counts the time since the last run."><input name="dailyTime" type="time" required value={time} onChange={event => setTime(event.target.value)} className="fm-field" /></Field>
    <p className="fm-meta">Times are in {zone}.{schedule && schedule.time_zone !== zone ? ` This schedule now runs in ${schedule.time_zone}. Saving moves it to ${zone}.` : ""}</p>
    <p className="fm-meta">Saving creates a draft. It does not turn the schedule on, and it turns off a schedule that is on.</p>
    {state.error ? <p role="alert" className="fm-note">{state.error}</p> : null}
    <div className="fm-decision"><FormButton type="submit" variant={schedule ? "secondary" : "primary"} loading={pending}>{pending ? "Saving…" : "Save draft"}</FormButton></div>
  </form>;
}
