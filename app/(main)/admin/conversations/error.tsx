"use client";
import { useEffect } from "react";
import { FormButton } from "@/components/form/button";

/** Keeps inbox failures inside the app shell. */
export default function ConversationsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Conversations page error", error.digest ?? ""); }, [error]);
  return (
    <main className="fm-page fm-width-narrow" role="alert">
      <h1 className="fm-title fm-title--compact">Conversations could not load</h1>
      <p className="fm-lead">Something went wrong while opening the inbox. Your messages are safe. Try again, or reload the page.</p>
      <div><FormButton variant="primary" onClick={() => reset()}>Try again</FormButton></div>
    </main>
  );
}
