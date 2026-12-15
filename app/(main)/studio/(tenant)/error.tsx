"use client";
import { useEffect, useState } from "react";
import { FormButton } from "@/components/form/button";
import { StudioUnavailable } from "../_components/studio-unavailable";

/** Keeps Studio page failures inside the app shell; a restricted provider shows the unavailable state. */
export default function StudioError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [unavailable, setUnavailable] = useState<boolean | null>(null);
  useEffect(() => {
    console.error("Studio page error", error.digest ?? "");
    let alive = true;
    fetch("/api/studio/tenant-context", { cache: "no-store" })
      .then(response => response.ok ? response.json() : null)
      .then(body => { if (alive) setUnavailable(body?.studioUnavailable === true); })
      .catch(() => { if (alive) setUnavailable(false); });
    return () => { alive = false; };
  }, [error]);
  if (unavailable === null) return null;
  if (unavailable) return <StudioUnavailable />;
  return (
    <main className="fm-page fm-width-narrow" role="alert">
      <h1 className="fm-title fm-title--compact">This Studio page couldn&apos;t load</h1>
      <p className="fm-lead">Something went wrong. Try again, or reload the page. If it keeps happening, open another Studio page and come back later.</p>
      <div><FormButton variant="primary" onClick={() => reset()}>Try again</FormButton></div>
    </main>
  );
}
