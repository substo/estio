"use client";
import { useActionState, useState } from "react";
import { saveContentAction } from "@/app/(main)/studio/(tenant)/content/actions";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { FormButton, FormButtonLink } from "@/components/form/button";
import { Field, FormPage } from "@/components/form/content";

export function FirstContent({ locationId, recordId, stage }: {
  locationId: string; recordId: string; stage: "idea" | "script";
}) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [state, save, pending] = useActionState(saveContentAction.bind(null, locationId, recordId, 0), {});
  const script = stage === "script";
  const heading = script ? "Write a script draft" : "Save an idea";
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, { label: heading }]}>
      <h1 className="fm-title fm-title--compact">{heading}</h1>
    </StudioPageHeader>
    <p className="fm-body">Write in your own words. You can reopen this draft in Content pipeline. Saving does not publish it.</p>
    <details className="fm-body">
      <summary className="cursor-pointer">See a fictional example</summary>
      <p className="fm-meta"><b>Inside a bicycle workshop</b></p>
      <p className="fm-meta">{script
        ? "“Hear that click? Let’s find out what causes it.” Show the loose chain, adjust it and spin the wheel again."
        : "Show new cyclists how to spot a loose chain. Compare the sound before and after a repair."}</p>
    </details>
    <form className="fm-panel" action={save}>
      <input type="hidden" name="stage" value={stage} />
      <Field label="Working title">
        <input required name="title" className="fm-field" maxLength={180} value={title} onChange={event => setTitle(event.target.value)} />
      </Field>
      <Field label={script ? "Script draft" : "Idea summary"} hint={script ? "Start with the opening lines." : "What will your audience learn?"}>
        <textarea required name={script ? "script" : "summary"} className="fm-field" rows={6} maxLength={20000}
          value={text} onChange={event => setText(event.target.value)} />
      </Field>
      {state.error && <p className="fm-note" role="alert">{state.error}</p>}
      <div className="fm-decision">
        <FormButton variant="primary" type="submit" loading={pending} disabled={!title.trim() || !text.trim()}>
          {script ? "Save draft" : "Save idea"}
        </FormButton>
        <FormButtonLink href="/studio/content" variant="ghost">Open content pipeline</FormButtonLink>
      </div>
    </form>
  </FormPage>;
}
