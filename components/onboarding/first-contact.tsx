"use client";
import { useState } from "react";
import { createContact } from "@/app/(main)/admin/contacts/actions";
import { FormButton, FormButtonLink } from "@/components/form/button";
import { Crumbs, Field, FormPage } from "@/components/form/content";

export function FirstContact({ locationId, assignedTo, app }: {
  locationId: string; assignedTo: string; app: "estio" | "substo";
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(form: FormData) {
    if (busy) return;
    setError("");
    for (const key of ["name", "email", "leadNextAction"]) form.set(key, String(form.get(key) ?? "").trim());
    if (!form.get("name") || !form.get("leadNextAction")) {
      setError("Enter a contact name and a follow-up action.");
      return;
    }
    form.set("locationId", locationId);
    // The default Contacts list shows only the current person's assigned contacts.
    form.set("leadAssignedToAgent", assignedTo);
    // Creating a contact is not consent for automatic property emails.
    if (app === "estio") form.set("matchingEmailMatchedProperties", "No - Manual");
    setBusy(true);
    try {
      const result = await createContact({}, form);
      if (result.success && result.contact) {
        window.location.replace(`/admin/contacts/${encodeURIComponent(result.contact.id)}/view`);
        return;
      }
      setError(result.errors?.email?.[0] || result.message || "Could not save this contact.");
    } catch {
      setError("We couldn’t confirm the save. Check Contacts before you try again.");
    }
    setBusy(false);
  }

  return <FormPage width="narrow">
    <Crumbs items={[{ label: "Contacts", href: "/admin/contacts" }, { label: "Add contact" }]} />
    <h1 className="fm-title fm-title--compact">Add a contact and follow-up</h1>
    <p className="fm-body">Save a next action on the contact. This sends no message.</p>
    <details className="fm-body">
      <summary className="cursor-pointer">See a fictional example</summary>
      <p className="fm-meta">{app === "estio"
        ? "Alex Reed asked about a flat. Call on 15 May to arrange a viewing."
        : "Alex Reed asked about a workshop. Call on 15 May to confirm a place."}</p>
    </details>
    <form className="fm-panel" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      void save(new FormData(event.currentTarget));
    }}>
      <Field label="Contact name"><input className="fm-field" required name="name" maxLength={200} /></Field>
      <Field label="Email (optional)"><input className="fm-field" type="email" name="email" maxLength={254} /></Field>
      <Field label="Next action"><input className="fm-field" required name="leadNextAction" maxLength={500} /></Field>
      <Field label="Follow-up date"><input className="fm-field" required type="date" name="leadFollowUpDate" /></Field>
      {error && <p className="fm-note" role="alert">{error}</p>}
      <div className="fm-decision">
        <FormButton type="submit" variant="primary" loading={busy}>Save contact and follow-up</FormButton>
        <FormButtonLink href="/admin/contacts" variant="ghost">Open contacts</FormButtonLink>
      </div>
    </form>
  </FormPage>;
}
