"use client";

import { useState } from "react";
import { AVAILABLE_TASK_REMINDER_OFFSETS_MINUTES, reminderOffsetLabel } from "@/lib/tasks/reminder-config";
import { FormButton } from "@/components/form/button";
import { SettingsCard, SettingsRow } from "@/app/(main)/settings/_components/settings-ui";
import { SaveNote } from "@/app/(main)/settings/_components/settings-controls";
import { Switch } from "@/components/ui/switch";
import type { NotificationFeatureFlagsState, NotificationPreferenceDraft } from "@/components/notifications/use-notification-preferences";

type NotificationPreferencesCardProps = {
  draft: NotificationPreferenceDraft;
  setDraft: React.Dispatch<React.SetStateAction<NotificationPreferenceDraft>>;
  toggleOffset: (offset: number, checked: boolean) => void;
  savePreferences: () => Promise<{ success: boolean }>;
  savingPreferences: boolean;
  featureFlags?: NotificationFeatureFlagsState;
};

const hour = (value: string) => Math.max(0, Math.min(23, Math.trunc(Number(value || 0)) || 0));
const hourLabel = (value: number) => `${String(value).padStart(2, "0")}:00`;

export function NotificationPreferencesCard({
  draft,
  setDraft,
  toggleOffset,
  savePreferences,
  savingPreferences,
  featureFlags,
}: NotificationPreferencesCardProps) {
  const [result, setResult] = useState<"saved" | "failed" | null>(null);
  const change = (patch: Partial<NotificationPreferenceDraft>) => { setResult(null); setDraft((current) => ({ ...current, ...patch })); };

  if (featureFlags?.reminderUi === false) {
    return <SettingsCard id="reminders" title="Reminders" help="Reminder settings are turned off for this environment." />;
  }

  const sameHours = draft.quietHoursEnabled && draft.quietHoursStartHour === draft.quietHoursEndHour;

  return (
    <SettingsCard id="reminders" title="Reminders" help="How deadlines on tasks assigned to you reach you. The bell is your inbox. This page holds the settings.">
      <SettingsRow label="Task reminders" help="The main switch for all deadline reminders on tasks assigned to you.">
        <Switch aria-label="Task reminders" checked={draft.enabled} onCheckedChange={(checked) => change({ enabled: checked })} />
      </SettingsRow>
      <SettingsRow label="In the app" help="Show reminders in the bell and the live inbox.">
        <Switch aria-label="In-app reminders" checked={draft.inAppEnabled} disabled={!draft.enabled} onCheckedChange={(checked) => change({ inAppEnabled: checked })} />
      </SettingsRow>
      <SettingsRow label="Browser push" help="Let browsers you have turned on receive your reminders. Turn browsers on or off under This browser.">
        <Switch aria-label="Browser push reminders" checked={draft.webPushEnabled} disabled={!draft.enabled} onCheckedChange={(checked) => change({ webPushEnabled: checked })} />
      </SettingsRow>
      <SettingsRow label="Quiet hours" help="Hold reminders that arrive inside this window until it ends.">
        <Switch aria-label="Quiet hours" checked={draft.quietHoursEnabled} disabled={!draft.enabled} onCheckedChange={(checked) => change({ quietHoursEnabled: checked })} />
      </SettingsRow>
      {draft.quietHoursEnabled ? <SettingsRow label="Quiet window" help={sameHours ? "Start and end are the same hour, so the window is empty." : `Quiet from ${hourLabel(draft.quietHoursStartHour)} to ${hourLabel(draft.quietHoursEndHour)}.`}>
        <label className="fm-label"><span>Start (0 to 23)</span>
          <input className="fm-field" style={{ width: "6rem" }} type="number" min={0} max={23} value={draft.quietHoursStartHour} disabled={!draft.enabled}
            onChange={(event) => change({ quietHoursStartHour: hour(event.target.value) })} /></label>
        <label className="fm-label"><span>End (0 to 23)</span>
          <input className="fm-field" style={{ width: "6rem" }} type="number" min={0} max={23} value={draft.quietHoursEndHour} disabled={!draft.enabled}
            onChange={(event) => change({ quietHoursEndHour: hour(event.target.value) })} /></label>
      </SettingsRow> : null}
      <fieldset style={{ border: 0, margin: 0, padding: 0, display: "grid", gap: "0.5rem" }} disabled={!draft.enabled}>
        <legend className="fm-h4">Default reminder timing</legend>
        <p className="fm-meta">Used when a task has the default reminder mode. A task with its own reminders overrides these. Reminders are created only for open tasks with an assignee and a due date.</p>
        <div className="fm-set-grid">
          {AVAILABLE_TASK_REMINDER_OFFSETS_MINUTES.map((offset) => (
            <label key={offset} className="fm-check">
              <input type="checkbox" checked={draft.defaultOffsets.includes(offset)} onChange={(event) => { setResult(null); toggleOffset(offset, event.target.checked); }} />
              <span>{reminderOffsetLabel(offset)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="fm-set-actions">
        <SaveNote error={result === "failed" ? "Your settings were not saved. Try again." : null} saved={result === "saved"} savedText="Reminder settings saved." />
        <FormButton variant="primary" loading={savingPreferences} onClick={async () => {
          const outcome = await savePreferences();
          setResult(outcome.success ? "saved" : "failed");
        }}>Save reminder settings</FormButton>
      </div>
    </SettingsCard>
  );
}
