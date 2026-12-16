"use client";
import { useEffect } from "react";
import Link from "next/link";
import { FormButton, formButtonClass } from "@/components/form/button";

/** Keeps property page failures inside the app shell. */
export default function PropertiesError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Properties page error", error.digest ?? ""); }, [error]);
  return (
    <main className="fm-page fm-width-narrow" role="alert">
      <h1 className="fm-title fm-title--compact">This property page couldn&apos;t load</h1>
      <p className="fm-lead">Something went wrong. Try again, or go back to the property list. If it keeps happening, try again later.</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        <FormButton variant="primary" onClick={() => reset()}>Try again</FormButton>
        <Link href="/admin/properties" className={formButtonClass({ variant: "surface" })}>Back to properties</Link>
      </div>
    </main>
  );
}
