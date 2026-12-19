"use client";

import Link from "next/link";
import { useActionState } from "react";
import { saveWebsitePublicationAction, type WebsiteFormState } from "./actions";
import { FormButton } from "@/components/form/button";

export function WebsiteForm({ locationId, published, canPublish }: { locationId: string; published: boolean; canPublish: boolean }) {
  const [state, action, pending] = useActionState(saveWebsitePublicationAction, {} as WebsiteFormState);
  return <form action={action} className="grid gap-3">
    <input type="hidden" name="locationId" value={locationId} />
    <input type="hidden" name="published" value={String(!published)} />
    <p className="fm-meta">{published ? "Unpublish to hide the whole website. Your pages and posts keep their saved status." : "Publish to make your published pages and posts visible to visitors."}</p>
    <div>
      <FormButton type="submit" variant={published ? "surface" : "primary"} loading={pending} disabled={!published && !canPublish}>
        {published ? "Unpublish website" : "Publish website"}
      </FormButton>
    </div>
    {!canPublish && !published && <p className="fm-note">Activate a verified primary domain in <Link className="fm-link" href="/settings/website/domains">Domains</Link> before publishing.</p>}
    {state.error && <p role="alert" className="fm-note">{state.error} <Link className="fm-link" href="/settings/website/domains">Check domains</Link></p>}
    {state.message && !pending && <p role="status" className="fm-meta">{state.message}</p>}
  </form>;
}
