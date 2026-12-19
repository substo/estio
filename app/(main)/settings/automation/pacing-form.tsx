"use client";

import { useActionState, useRef, useState, type FormEvent } from "react";
import { ChevronRight } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { FormButton } from "@/components/form/button";
import type { AutomationConfig, PlatformPacing } from "@/lib/studio/automation-policy";
import { saveAutomationAction, type AutomationFormState } from "./actions";
import {
  matchingPreset, pacingDraft, pacingErrors, pacingFields, pacingPresets, samePacingDraft,
  type PacingDraft, type PacingField, type PacingPreset,
} from "./pacing-draft";

const presets = [
  { key: "recommended", label: "Recommended" },
  { key: "conservative", label: "Conservative" },
  { key: "custom", label: "Custom" },
] as const;

function PresetPicker({ selected, onSelect }: { selected: PacingPreset; onSelect: (preset: PacingPreset) => void }) {
  return <fieldset className="min-w-0">
    <legend className="fm-h4 pb-2">Activity preset</legend>
    <div className="grid gap-2 sm:grid-cols-3">
      {presets.map(({ key, label }) => {
        const profile = key === "custom" ? null : pacingPresets[key];
        return <label key={key} className="flex min-w-0 cursor-pointer items-start gap-2 rounded-xl border border-transparent bg-form-surface p-3 has-[:checked]:border-form-accent">
          <input type="radio" name="activityPreset" className="mt-1 shrink-0 accent-form-accent" checked={selected === key} onChange={() => onSelect(key)} />
          <span className="min-w-0">
            <span className="fm-h4 block">{label}</span>
            <span className="fm-meta mt-1 block">{profile ? <>
              Manual cap off · Background {profile.backgroundPerHour}/h · Media {profile.mediaPerHour}/h
              <br />{profile.minIntervalSeconds}–{profile.maxIntervalSeconds} s between jobs
            </> : "Set your own caps and interval."}</span>
          </span>
        </label>;
      })}
    </div>
  </fieldset>;
}

type Scope = "defaults" | "youtube";
type FieldName = `${Scope}.${PacingField}`;

const groups = [
  { label: "Manual comments", help: "The Fetch comments action in Library.", fields: ["commentsPerHour"] },
  { label: "Background and media", help: "Imports and watches use the background cap. Explicit transcriptions and Fetch details use the media cap.", fields: ["backgroundPerHour", "mediaPerHour"] },
  { label: "Time between jobs", help: "The Mac sets the wait from the last job’s workload. Time you spend reading after a fetch counts toward that wait.", fields: ["minIntervalSeconds", "maxIntervalSeconds"] },
] as const satisfies readonly { label: string; help: string; fields: readonly PacingField[] }[];

function PacingFields({ scope, draft, editable, showErrors, onChange }: {
  scope: Scope; draft: PacingDraft; editable: boolean;
  showErrors?: boolean;
  onChange?: (key: PacingField, value: string) => void;
}) {
  const errors = pacingErrors(draft);
  return <div className="grid gap-4 md:grid-cols-[minmax(0,0.82fr)_minmax(0,1.3fr)_minmax(0,1fr)]">
    {groups.map(group => <fieldset key={group.label} className="min-w-0 border-t border-form-line pt-2">
      <legend className="fm-h4 pr-2">{group.label}</legend>
      <p className="fm-meta pb-2">{group.help}</p>
      <div className="grid gap-2">
        {group.fields.map(key => {
          const name: FieldName = `${scope}.${key}`;
          const { label, bounds } = pacingFields[key];
          const unit = key.endsWith("Seconds") ? "seconds" : "jobs/hour";
          const error = showErrors ? errors[key] : undefined;
          return <div key={key} className="grid min-w-0 gap-1">
            {editable ? <>
              <label className="fm-meta font-medium" htmlFor={name}>{label}</label>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <input id={name} name={name} className="fm-field max-w-24 ring-1 ring-inset ring-form-line" inputMode="numeric" type="number" step={1}
                  min={bounds.min} max={bounds.max} required={key !== "commentsPerHour"} placeholder={key === "commentsPerHour" ? "Off" : undefined}
                  value={draft[key]} onChange={event => onChange?.(key, event.target.value)}
                  aria-invalid={Boolean(error)} aria-describedby={`${name}-range${error ? ` ${name}-error` : ""}`} />
                <span id={`${name}-range`} className="fm-meta">{bounds.min}–{bounds.max} {unit}{key === "commentsPerHour" ? " or blank for no cap" : ""}</span>
              </div>
              {error ? <p id={`${name}-error`} className="fm-set-status fm-set-status--error">{error}</p> : null}
            </> : <p className="fm-body flex flex-wrap items-baseline justify-between gap-x-2">
              <span>{label}</span>
              <strong>{draft[key] ? `${draft[key]} ${draft[key] === "1" && unit === "seconds" ? "second" : unit}` : "Off"}</strong>
            </p>}
          </div>;
        })}
      </div>
    </fieldset>)}
  </div>;
}

function PacingEditor({ locationId, config, action, pending, awaitingSave, savedMessage }: {
  locationId: string; config: AutomationConfig; action: (data: FormData) => void; pending: boolean;
  awaitingSave: boolean; savedMessage?: string;
}) {
  const { defaults, youtube } = config.value;
  const [selected, setSelected] = useState<PacingPreset>(() => matchingPreset(pacingDraft(defaults)));
  const [values, setValues] = useState(() => pacingDraft(defaults));
  const [custom, setCustom] = useState(() => pacingDraft(defaults));
  const [override, setOverride] = useState<PacingDraft | null>(() => youtube ? pacingDraft(youtube) : null);
  const [overrideEnabled, setOverrideEnabled] = useState(Boolean(youtube));
  const [submitted, setSubmitted] = useState(false);
  const restore = useRef<HTMLButtonElement>(null);
  const youtubeDisclosure = useRef<HTMLDetailsElement>(null);
  const dirty = !samePacingDraft(values, pacingDraft(defaults)) || overrideEnabled !== Boolean(youtube)
    || Boolean(youtube && overrideEnabled && override && !samePacingDraft(override, pacingDraft(youtube)));

  function selectPreset(preset: PacingPreset) {
    setSelected(preset);
    setValues(preset === "custom" ? custom : pacingDraft(pacingPresets[preset]));
  }

  function editDefault(key: PacingField, value: string) {
    const edited = { ...values, [key]: value };
    setSelected("custom");
    setValues(edited);
    setCustom(edited);
  }

  function validateSubmit(event: FormEvent<HTMLFormElement>) {
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (submitter?.value === "reset") return;
    setSubmitted(true);
    const invalidDefault = Object.keys(pacingErrors(values))[0];
    const invalidOverride = overrideEnabled && override ? Object.keys(pacingErrors(override))[0] : undefined;
    if (!invalidDefault && !invalidOverride) return;
    event.preventDefault();
    if (!invalidDefault && youtubeDisclosure.current) youtubeDisclosure.current.open = true;
    const target = document.getElementById(invalidDefault ? `defaults.${invalidDefault}` : `youtube.${invalidOverride}`);
    requestAnimationFrame(() => target?.focus());
  }

  const sharedCap = youtube?.legacySharedMediaPerHour;
  const sharedCapRetained = sharedCap !== undefined && Number(override?.backgroundPerHour) === youtube?.backgroundPerHour
    && Number(override?.mediaPerHour) === youtube?.mediaPerHour;

  return <form action={action} onSubmit={validateSubmit} noValidate className="grid gap-4">
    <input type="hidden" name="locationId" value={locationId} />
    <input type="hidden" name="version" value={config.version} />
    <input type="hidden" name="schemaVersion" value="2" />
    <fieldset disabled={pending} className="grid min-w-0 gap-4">
      <legend className="sr-only">Default limits</legend>
      <div className="grid gap-2">
        <PresetPicker selected={selected} onSelect={selectPreset} />
        {overrideEnabled && <p className="fm-meta">YouTube uses separate limits. Changing the preset only changes the defaults.</p>}
      </div>
      <PacingFields scope="defaults" draft={values} editable onChange={editDefault} showErrors={submitted} />
      <OverrideDisclosure disclosureRef={youtubeDisclosure} enabled={overrideEnabled}>
        <label className="fm-body flex items-center gap-2">
          <input type="checkbox" name="youtubeOverride" className="accent-form-accent" checked={overrideEnabled} onChange={event => {
            if (event.target.checked && !override) setOverride({ ...values });
            setOverrideEnabled(event.target.checked);
          }} /> Use separate limits for YouTube
        </label>
        {overrideEnabled && override ? <>
          {sharedCap !== undefined ? <p className="fm-meta">{sharedCapRetained
            ? `The legacy combined cap of ${sharedCap} jobs/hour still applies to background and media work.`
            : `Saving these cap changes removes the legacy combined cap of ${sharedCap} jobs/hour.`}</p> : null}
          <PacingFields scope="youtube" draft={override} editable showErrors={submitted} onChange={(key, value) => setOverride({ ...override, [key]: value })} />
        </> : null}
      </OverrideDisclosure>
    </fieldset>
    <div className="flex flex-wrap items-center gap-2">
      <FormButton type="submit" name="intent" value="save" variant="primary" loading={pending}>Save limits</FormButton>
      <button ref={restore} type="submit" name="intent" value="reset" hidden />
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <FormButton type="button" variant="surface" className="max-w-full !whitespace-normal" disabled={pending}>Restore recommended settings</FormButton>
        </AlertDialogTrigger>
        <AlertDialogContent className="max-h-[90dvh] w-[min(94vw,30rem)] overflow-y-auto rounded-xl font-form">
          <AlertDialogHeader>
            <AlertDialogTitle>Restore recommended settings?</AlertDialogTitle>
            <AlertDialogDescription>This replaces the saved default limits and removes the YouTube override.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-y-2">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => restore.current?.click()}>Restore settings</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {!pending && !awaitingSave && (dirty ? <span className="fm-meta">Unsaved changes</span>
        : savedMessage && <span role="status" className="fm-set-status">{savedMessage}</span>)}
    </div>
  </form>;
}

function OverrideDisclosure({ disclosureRef, enabled, children }: {
  disclosureRef?: React.Ref<HTMLDetailsElement>; enabled: boolean; children: React.ReactNode;
}) {
  return <details ref={disclosureRef} className="group min-w-0 rounded-xl bg-form-surface">
    <summary className="fm-body flex cursor-pointer list-none flex-wrap items-center gap-2 rounded-xl p-3 font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent [&::-webkit-details-marker]:hidden">
      <ChevronRight className="size-4 shrink-0 group-open:rotate-90" aria-hidden="true" />
      YouTube override <span className="fm-tag ml-auto">{enabled ? "Separate limits" : "Uses defaults"}</span>
    </summary>
    <div className="grid gap-3 px-3 pb-3">{children}</div>
  </details>;
}

function ReadOnlyPacing({ defaults, youtube }: { defaults: PlatformPacing; youtube: PlatformPacing | null }) {
  return <>
    <p className="fm-body">Default limits <span className="fm-tag ml-1">{presets.find(preset => preset.key === matchingPreset(pacingDraft(defaults)))?.label}</span></p>
    <PacingFields scope="defaults" draft={pacingDraft(defaults)} editable={false} />
    {youtube ? <OverrideDisclosure enabled>
      {youtube.legacySharedMediaPerHour !== undefined ? <p className="fm-meta">A combined cap of {youtube.legacySharedMediaPerHour} jobs/hour also applies to background and media work.</p> : null}
      <PacingFields scope="youtube" draft={pacingDraft(youtube)} editable={false} />
    </OverrideDisclosure> : <p className="fm-meta">YouTube uses the default limits.</p>}
  </>;
}

type EditorProps = {
  locationId: string;
  config: AutomationConfig;
  onSavedAction: () => void;
  awaitingSave: boolean;
};

function EditablePacing({ locationId, config, onSavedAction, awaitingSave }: EditorProps) {
  const [state, action, pending] = useActionState(async (previous: AutomationFormState, data: FormData) => {
    let result: AutomationFormState;
    try {
      result = await saveAutomationAction(previous, data);
    } catch {
      // A disconnected tab cannot know whether the write reached the server.
      return { error: "Could not confirm the save. Check the saved limits before trying again." };
    }
    if (result.message && !result.error) onSavedAction();
    return result;
  }, {});
  return <>
    <PacingEditor key={config.version} locationId={locationId} config={config} action={action} pending={pending}
      awaitingSave={awaitingSave} savedMessage={state.message} />
    {pending ? <p role="status" className="fm-set-status">Saving limits…</p> : null}
    {state.error && !pending ? <p role="alert" className="fm-set-status fm-set-status--error">{state.error}</p> : null}
  </>;
}

export function PacingForm({ canEdit, ...props }: EditorProps & { canEdit: boolean }) {
  return canEdit ? <EditablePacing {...props} /> : <ReadOnlyPacing {...props.config.value} />;
}
