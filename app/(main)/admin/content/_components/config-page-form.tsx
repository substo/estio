"use client";

import { useActionState, useState } from "react";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";
import { HeroImageField } from "./content-client";
import { saveFailureText } from "./content-text";

type ConfigState = { message?: string; success?: boolean };
export type ConfigField = { name: string; label: string; placeholder?: string; hint?: string; defaultValue?: string; multiline?: boolean };
export type ConfigSection = { heading: string; lead?: string; fields: ConfigField[]; header?: boolean };

/**
 * One form for the small website pages (Favorites, Search, Submissions). Sections are panels; the header section adds
 * the header style and the hero image. The result sits next to the Save button, not only in a toast.
 */
export function ConfigPageForm({ action, locationId, siteConfig, sections, saveLabel, headerStyle: initialHeaderStyle, heroImage }: {
  action: (prev: ConfigState, formData: FormData) => Promise<ConfigState>;
  locationId: string;
  siteConfig: unknown;
  sections: ConfigSection[];
  saveLabel: string;
  headerStyle: string;
  heroImage: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ConfigState);
  const [headerStyle, setHeaderStyle] = useState(initialHeaderStyle);
  const [hero, setHero] = useState(heroImage);

  return <form action={formAction} className="grid gap-4">
    <input type="hidden" name="locationId" value={locationId} />
    {sections.map((section) => <section key={section.heading} className="fm-panel" style={{ gap: "0.9rem", padding: "1.1rem 1.25rem" }}>
      <div style={{ display: "grid", gap: "0.2rem" }}>
        <h2 className="fm-h3">{section.heading}</h2>
        {section.lead ? <p className="fm-meta">{section.lead}</p> : null}
      </div>
      {section.fields.map((f) => <Field key={f.name} label={f.label} hint={f.hint}>
        {f.multiline
          ? <textarea className="fm-field" name={f.name} defaultValue={f.defaultValue} placeholder={f.placeholder} rows={3} />
          : <input className="fm-field" name={f.name} defaultValue={f.defaultValue} placeholder={f.placeholder} />}
      </Field>)}
      {section.header ? <>
        <Field label="Header style" hint={'"Transparent" needs a hero image to look right. "Solid" adds a standard header bar.'}>
          <select className="fm-field" name="headerStyle" value={headerStyle} onChange={(e) => setHeaderStyle(e.target.value)}>
            <option value="solid">Solid</option>
            <option value="transparent">Transparent (over the hero image)</option>
          </select>
        </Field>
        {headerStyle === "transparent"
          ? <HeroImageField value={hero} onChange={setHero} siteConfig={siteConfig} />
          : <input type="hidden" name="heroImage" value="" />}
      </> : null}
    </section>)}

    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem" }}>
      <FormButton type="submit" variant="primary" loading={pending}>{saveLabel}</FormButton>
      {state.message && !pending
        ? <p role={state.success ? "status" : "alert"} className={state.success ? "fm-meta" : "fm-note"}>{state.success ? state.message : saveFailureText(state.message)}</p>
        : null}
    </div>
  </form>;
}
