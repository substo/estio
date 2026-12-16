"use client";
import { useEffect } from "react";
import { FormButton } from "@/components/form/button";

/** Keeps company page failures inside the app shell. */
export default function CompaniesError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Companies page error", error.digest ?? ""); }, [error]);
  return (
    <main className="fm-page fm-width-narrow" role="alert">
      <h1 className="fm-title fm-title--compact">This companies page couldn&apos;t load</h1>
      <p className="fm-lead">Something went wrong. Try again, or reload the page. If it keeps happening, go back to the company list and try again later.</p>
      <div><FormButton variant="primary" onClick={() => reset()}>Try again</FormButton></div>
    </main>
  );
}
