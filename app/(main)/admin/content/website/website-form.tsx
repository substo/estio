"use client";
import { useActionState } from "react";
import { saveSubstoWebsiteAction, type WebsiteFormState } from "./actions";
import type { WebsiteSettings } from "@/lib/substo-sites/policy";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";

/** The brand website's address and publish switch. Changing the address needs a tick, because old links stop working. */
export function WebsiteForm({ slug, published, settings, origin }: { slug: string; published: boolean; settings: WebsiteSettings; origin: string }) {
  const [state, action, pending] = useActionState(saveSubstoWebsiteAction, {} as WebsiteFormState);
  return <form action={action} className="grid gap-4">
    <section className="fm-panel" style={{ gap: "0.9rem", padding: "1.1rem 1.25rem" }}>
      <Field label="Website address" hint={`Visitors open ${origin}/sites/ followed by this address. Use 3 to 63 lowercase letters, numbers and dashes.`}>
        <span style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <span className="fm-meta">{origin}/sites/</span>
          <input className="fm-field" style={{ flex: "1 1 12rem", width: "auto" }} name="slug" defaultValue={slug} required minLength={3} maxLength={63} pattern="[a-z0-9]+(-[a-z0-9]+)*" />
        </span>
      </Field>
      <label className="fm-check"><input name="confirmAddressChange" type="checkbox" /><span>I am changing the address. Existing links will stop working.</span></label>
    </section>
    {Object.entries(settings).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
    <label className="fm-panel fm-check" style={{ padding: "1.1rem 1.25rem" }}>
      <input type="checkbox" name="published" defaultChecked={published} />
      <span><strong>Publish the website</strong><span className="fm-meta" style={{ display: "block" }}>Makes the brand name, description, contact details and your published pages and posts visible to anyone. Turn it off to hide the whole website.</span></span>
    </label>
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem" }}>
      <FormButton type="submit" variant="primary" loading={pending}>Save website</FormButton>
      {state.error ? <p role="alert" className="fm-note">{state.error}</p> : null}
      {state.message && !pending ? <p role="status" className="fm-meta">{state.message}</p> : null}
    </div>
  </form>;
}
