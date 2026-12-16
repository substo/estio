"use client";

import { useState } from "react";
import { FormButton } from "@/components/form/button";

export type PlatformAccessBannerData = {
  /** The Location being viewed. */
  locationName: string;
  platformLocationId: string;
  platformLocationName: string;
};

/** Shown while a platform administrator views a Location they are not a member of. */
export function PlatformAccessBanner({ context }: { context: PlatformAccessBannerData }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function returnToPlatformLocation() {
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/active-location", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: context.platformLocationId }),
      });
      if (!response.ok) throw new Error("failed");
      window.location.assign("/admin");
    } catch {
      setError("Could not return. Try again.");
      setBusy(false);
    }
  }

  return (
    <aside aria-label="Platform administrator access" className="fm-banner sticky top-0 z-[100]">
      <div className="min-w-0 text-center sm:text-left">
        <strong>You are viewing {context.locationName} as platform administrator.</strong>
      </div>
      <FormButton size="sm" variant="surface" onClick={returnToPlatformLocation} loading={busy}>Return to {context.platformLocationName}</FormButton>
      {error ? <p role="alert" className="basis-full text-center font-semibold">{error}</p> : null}
    </aside>
  );
}
