"use client";

import { useActionState, useRef, useState } from "react";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";
import { MAX_SCRIPT_TEMPLATE_BEATS, type ScriptTemplateDraft } from "@/lib/studio/script-template-policy";

type TemplateAction = (state: { error?: string }, form: FormData) => Promise<{ error?: string }>;
const inputClass = "fm-field";

export function ScriptTemplateForm({ initial, action }: { initial?: ScriptTemplateDraft; action: TemplateAction }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [purpose, setPurpose] = useState(initial?.purpose ?? "");
  const [beats, setBeats] = useState(() =>
    (initial?.beats ?? [{ name: "", guidance: "" }]).map((beat, key) => ({ ...beat, key })));
  const nextKey = useRef(beats.length);
  const [state, submit, pending] = useActionState(action, {});

  function moveBeat(from: number, to: number) {
    setBeats(current => {
      const reordered = [...current];
      const [beat] = reordered.splice(from, 1);
      reordered.splice(to, 0, beat);
      return reordered;
    });
  }

  return <form action={submit} style={{ display: "grid", gap: "1.25rem" }}>
    <Field label="Name"><input name="name" className={inputClass} maxLength={120} required value={name} onChange={event => setName(event.target.value)} /></Field>
    <Field label="Purpose" hint="What kind of video this structure is for."><textarea name="purpose" className={inputClass} maxLength={500} rows={2} required value={purpose} onChange={event => setPurpose(event.target.value)} /></Field>
    <div style={{ display: "grid", gap: "0.75rem" }}>
      <h2 className="fm-h3">Beats in script order</h2>
      {beats.map((beat, index) => <fieldset key={beat.key} className="fm-panel" style={{ minWidth: 0, border: 0, gap: "0.75rem", padding: "1rem 1.25rem", margin: 0 }}>
        <legend className="fm-h4" style={{ padding: 0, marginBottom: "0.5rem" }}>Beat {index + 1}</legend>
        <Field label="Beat name">
          <input name="beatName" className={inputClass} maxLength={80} required value={beat.name}
            onChange={event => setBeats(current => current.map(item => item.key === beat.key ? { ...item, name: event.target.value } : item))} />
        </Field>
        <Field label="Guidance">
          <textarea name="beatGuidance" className={inputClass} maxLength={500} rows={2} required value={beat.guidance}
            onChange={event => setBeats(current => current.map(item => item.key === beat.key ? { ...item, guidance: event.target.value } : item))} />
        </Field>
        {beats.length > 1 ? <div className="fm-decision">
          <FormButton size="sm" variant="surface" aria-label={`Move beat ${index + 1} up`} disabled={index === 0} onClick={() => moveBeat(index, index - 1)}>Move up</FormButton>
          <FormButton size="sm" variant="surface" aria-label={`Move beat ${index + 1} down`} disabled={index === beats.length - 1} onClick={() => moveBeat(index, index + 1)}>Move down</FormButton>
          <FormButton size="sm" variant="ghost" aria-label={`Remove beat ${index + 1}`} onClick={() => setBeats(current => current.filter(item => item.key !== beat.key))}>Remove</FormButton>
        </div> : null}
      </fieldset>)}
      <div className="fm-split">
        <FormButton size="sm" variant="surface" disabled={beats.length >= MAX_SCRIPT_TEMPLATE_BEATS}
          onClick={() => {
            const key = nextKey.current++;
            setBeats(current => [...current, { key, name: "", guidance: "" }]);
          }}>Add beat</FormButton>
        {beats.length >= MAX_SCRIPT_TEMPLATE_BEATS ? <span className="fm-meta">A template can have up to {MAX_SCRIPT_TEMPLATE_BEATS} beats.</span> : null}
      </div>
    </div>
    {state.error ? <p role="alert" className="fm-note">{state.error}</p> : null}
    <div className="fm-decision"><FormButton type="submit" variant="primary" loading={pending}>{pending ? "Saving…" : "Save draft"}</FormButton></div>
  </form>;
}

export function ApproveScriptTemplateForm({ action, version }: { action: () => Promise<{ error?: string }>; version: number }) {
  const [state, submit, pending] = useActionState(action, {});
  return <form action={submit} className="fm-panel" style={{ padding: "1rem 1.25rem" }}>
    <p className="fm-body">This draft is not available in the script editor until a Location admin approves it.</p>
    {state.error ? <p role="alert" className="fm-note">{state.error}</p> : null}
    <div><FormButton type="submit" variant="primary" size="sm" loading={pending}>{pending ? "Approving…" : `Approve version ${version}`}</FormButton></div>
  </form>;
}
