"use client";

import { useEffect, useState } from "react";
import { useAuth, useClerk } from "@clerk/nextjs";
import { FormButton } from "@/components/form/button";

export type ImpersonationBannerData = {
  targetName: string;
  targetEmail: string;
  locationName: string;
  sessionId: string;
};

export function ImpersonationBanner({ context }: { context: ImpersonationBannerData }) {
  const { actor, isLoaded } = useAuth();
  const clerk = useClerk();
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoaded || !actor) return;
    void fetch("/api/platform/impersonation/activate", { method: "POST" }).then((response) => {
      if (!response.ok) setError("This master login could not be verified. Sign out now.");
    }).catch(() => setError("This master login could not be verified. Sign out now."));
  }, [actor, isLoaded]);

  async function exitUserSession() {
    setEnding(true); setError(null);
    try {
      await fetch("/api/platform/impersonation/end", { method: "POST" });
      await clerk.signOut({ sessionId: context.sessionId, redirectUrl: "/sign-in" });
    } catch {
      setError("Sign out failed. Try again from the account menu.");
      setEnding(false);
    }
  }

  return (
    <aside aria-label="Master login status" className="fm-banner sticky top-0 z-[100]">
      <div className="min-w-0 text-center sm:text-left">
        <strong>Logged in as {context.targetName}</strong> <span>({context.targetEmail}) at {context.locationName}.</span>
      </div>
      <FormButton size="sm" variant="surface" onClick={exitUserSession} loading={ending}>Sign out user</FormButton>
      {error ? <p role="alert" className="basis-full text-center font-semibold">{error}</p> : null}
    </aside>
  );
}
