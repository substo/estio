"use client";
import { useEffect, useState } from "react";
import { FormButton } from "@/components/form/button";
import { Field, FormPage } from "@/components/form/content";
import { StudioBreadcrumb } from "@/app/(main)/studio/_components/studio-page-header";
import { firstActions, type FirstAction } from "@/lib/onboarding/entry";
import type { OnboardingView } from "@/lib/onboarding/view";

export function BusinessBasics({ view, studio, busy, error, save }: {
  view: OnboardingView; studio: boolean; busy: boolean; error: string;
  save: (body: Record<string, unknown>, after?: () => void) => Promise<boolean>;
}) {
  const fields = view.topics.flatMap(topic => topic.fields);
  const previousName = fields.find(field => field.key === "name")?.value ?? null;
  const previousTimeZone = fields.find(field => field.key === "timeZone")?.value ?? null;
  const [zone, setZone] = useState(String(previousTimeZone ?? ""));
  const [zones, setZones] = useState<string[]>([]);
  const [choice, setChoice] = useState<FirstAction>(view.firstAction ?? "contact");
  useEffect(() => {
    setZone(current => current || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    setZones(Intl.supportedValuesOf?.("timeZone") ?? []);
  }, []);

  return <FormPage width="narrow">
    {studio && <StudioBreadcrumb items={[{ label: "Business profile" }]} />}
    <h1 className="fm-title fm-title--compact">Confirm your business details</h1>
    <p className="fm-body">Your team shares these details. You can change them later in Settings.</p>
    <form className="fm-panel" onSubmit={event => {
      event.preventDefault();
      if (busy) return;
      const button = (event.nativeEvent as SubmitEvent).submitter;
      const mode = button?.getAttribute("value") || "manual";
      const name = new FormData(event.currentTarget).get("name");
      void save({ action: "basics", mode, name, timeZone: zone, firstAction: choice,
        version: view.version, previousName, previousTimeZone },
        mode === "manual" ? () => window.location.replace(firstActions[choice].href) : undefined);
    }}>
      <Field label="Business name">
        <input required name="name" autoComplete="organization" maxLength={100} defaultValue={String(previousName ?? "")} className="fm-field" />
      </Field>
      <Field label="Time zone" hint="Use the local time zone for your business.">
        <input required list="business-zones" maxLength={60} value={zone} onChange={event => setZone(event.target.value)} className="fm-field" />
      </Field>
      <datalist id="business-zones"><option value="UTC" />{zones.map(value => <option key={value} value={value} />)}</datalist>
      <Field label="What would you like to do first?">
        <select className="fm-field" value={choice} onChange={event => setChoice(event.target.value as FirstAction)}>
          {Object.entries(firstActions).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
        </select>
      </Field>
      <p className="fm-meta">Each choice saves your details. AI setup lets you choose when to start research.</p>
      {error && <p role="alert" className="fm-note">{error}</p>}
      <div className="fm-decision">
        <FormButton type="submit" value="manual" variant="primary" disabled={busy}>Continue without AI</FormButton>
        <FormButton type="submit" value="ai" disabled={busy}>Set up with AI</FormButton>
        <FormButton type="submit" value="later" variant="ghost" disabled={busy}>Save for later</FormButton>
      </div>
      {busy && <p className="fm-meta" role="status">Saving…</p>}
    </form>
  </FormPage>;
}
