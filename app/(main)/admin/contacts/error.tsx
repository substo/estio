"use client";
import { useEffect } from "react";
import { FormButton } from "@/components/form/button";

/** Keeps contact page failures inside the app shell. */
export default function ContactsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Contacts page error", error.digest ?? ""); }, [error]);
  return (
    <main className="fm-page fm-width-narrow" role="alert">
      <h1 className="fm-title fm-title--compact">This contacts page couldn&apos;t load</h1>
      <p className="fm-lead">Something went wrong. Try again, or reload the page. If it keeps happening, go back to the contact list and try again later.</p>
      <div><FormButton variant="primary" onClick={() => reset()}>Try again</FormButton></div>
    </main>
  );
}
