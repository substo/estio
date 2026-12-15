"use client";

import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import type { AuthRealm } from "@/lib/auth/auth-realm";
import { useState } from "react";
import { FormButton } from "@/components/form/button";

type LocationOption = { id: string; name: string | null };

export function LocationSelectionForm({ locations, hasAccessError, realm = "estio" }: { realm?: AuthRealm; locations: LocationOption[]; hasAccessError: boolean }) {
  const vocabulary = crmVocabulary(realm);
  const [selected, setSelected] = useState("");
  const [submitting, setSubmitting] = useState(false);
  return (
    <form action="/api/active-location" method="post" className="grid gap-5" onSubmit={() => setSubmitting(true)}>
      <input type="hidden" name="returnTo" value="/admin" />
      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="fm-sr">{vocabulary.availableTenants}</legend>
        {locations.map((location) => (
          <label key={location.id} className="fm-choice">
            <input type="radio" name="locationId" value={location.id} required checked={selected === location.id} onChange={() => setSelected(location.id)} />
            <span>{location.name || vocabulary.unnamedTenant}</span>
          </label>
        ))}
      </fieldset>
      {hasAccessError ? <p role="alert" className="fm-note">That {vocabulary.tenant} is no longer available. Choose another {vocabulary.tenant}.</p> : null}
      <FormButton type="submit" variant="primary" disabled={!selected} loading={submitting} className="w-full">Continue</FormButton>
    </form>
  );
}
