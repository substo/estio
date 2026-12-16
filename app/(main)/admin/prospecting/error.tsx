"use client";
import { useEffect } from "react";
import { FormButton } from "@/components/form/button";

/** Keeps prospecting failures inside the app shell. */
export default function ProspectingError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Prospecting page error", error.digest ?? ""); }, [error]);
  return (
    <main className="fm-page fm-width-narrow" role="alert">
      <h1 className="fm-title fm-title--compact">Prospecting couldn&apos;t load</h1>
      <p className="fm-lead">Something went wrong. Try again. If it keeps happening, try again later.</p>
      <div><FormButton variant="primary" onClick={() => reset()}>Try again</FormButton></div>
    </main>
  );
}
