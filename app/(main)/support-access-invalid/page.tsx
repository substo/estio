"use client";

import { useState } from "react";
import { useAuth, useClerk } from "@clerk/nextjs";
import { FormButton, FormPage, FormScope } from "@/components/form";

/** Shown when a platform admin's "sign in as this user" session ended or the user left the location. */
export default function InvalidMasterLoginPage() {
  const { sessionId } = useAuth();
  const clerk = useClerk();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function exit() {
    setBusy(true);
    setFailed(false);
    try {
      await fetch("/api/platform/impersonation/end", { method: "POST" }).catch(() => undefined);
      await clerk.signOut({ sessionId: sessionId || undefined, redirectUrl: "/sign-in" });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <FormScope>
      <FormPage width="narrow" className="min-h-[70vh] content-center justify-items-center gap-4 py-10 text-center">
        <h1 className="fm-title fm-title--compact">This user session has ended</h1>
        <p className="fm-lead">The sign-in expired, or the user no longer belongs to the location. Sign out of this user to go back to your own account.</p>
        <FormButton variant="primary" loading={busy} onClick={exit}>Sign out of this user</FormButton>
        {failed ? <p role="alert" className="fm-note">Signing out did not work. Try again.</p> : null}
      </FormPage>
    </FormScope>
  );
}
