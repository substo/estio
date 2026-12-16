"use client";
import { useEffect } from "react";
import { FormButton } from "@/components/form/button";

/** Keeps Live Assist failures inside the app shell. */
export default function LiveAssistError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Live Assist page error", error.digest ?? ""); }, [error]);
  return (
    <main className="fm-page fm-width-narrow" role="alert">
      <h1 className="fm-title fm-title--compact">Live Assist could not load</h1>
      <p className="fm-lead">Something went wrong. Sessions that were running keep their saved transcript. Try again, or reload the page.</p>
      <div><FormButton variant="primary" onClick={() => reset()}>Try again</FormButton></div>
    </main>
  );
}
