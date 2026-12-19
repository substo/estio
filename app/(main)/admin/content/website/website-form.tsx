"use client";
import { useActionState } from "react";
import { saveSubstoWebsiteAction, type WebsiteFormState } from "./actions";
import { FormButton } from "@/components/form/button";
export function WebsiteForm({ published }: { published: boolean }) {
  const [state, action, pending] = useActionState(saveSubstoWebsiteAction, {} as WebsiteFormState);
  return <form action={action} className="grid gap-4">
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
