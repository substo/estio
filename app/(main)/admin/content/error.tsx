"use client";
import { useEffect } from "react";
import { FormButton, formButtonClass } from "@/components/form/button";
import Link from "next/link";

/** Keeps website content failures inside the app shell. */
export default function ContentError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Website content page error", error.digest ?? ""); }, [error]);
  return (
    <main className="fm-page fm-width-narrow" role="alert">
      <h1 className="fm-title fm-title--compact">This page couldn&apos;t load</h1>
      <p className="fm-lead">Something went wrong. Try again, or go back to your pages. If it keeps happening, try again later.</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        <FormButton variant="primary" onClick={() => reset()}>Try again</FormButton>
        <Link href="/admin/content/pages" className={formButtonClass({ variant: "surface" })}>Back to pages</Link>
      </div>
    </main>
  );
}
