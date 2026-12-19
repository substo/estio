"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FormButton } from "@/components/form/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { trendsApi } from "./trends-api";

/** Trends is available but off. Admins get one card to turn it on. Members are told who can. The server decides which one renders. */
export function TrendsOptIn({ locationId, tenantWord, isAdmin, settingsVersion, monitoring = false }: { locationId: string; tenantWord: string; isAdmin: boolean; settingsVersion: number; monitoring?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function turnOn() {
    setPending(true); setError("");
    const result = await trendsApi<{ enabled: boolean; version: number }>(locationId, "settings", { method: "POST", body: { enabled: true, expectedVersion: settingsVersion } });
    setPending(false);
    if (result.ok) { router.refresh(); return; }
    setError(result.status === 409 ? "A teammate changed this setting. Reload the page to see the latest." : result.error);
  }
  if (!isAdmin) return <section className="fm-panel" aria-label="Trends is off">
    <h2 className="fm-h3">Trends is off</h2>
    <p className="fm-body">Ask an admin to turn on Trends.</p>
  </section>;
  return <section className="fm-panel" aria-label="Turn on Trends inbox">
    <h2 className="fm-h3">Turn on Trends inbox</h2>
    <p className="fm-body">{monitoring ? <>Use the inbox to review links your team adds. An admin must start each monitor separately. Existing monitors with active consent can resume when Trends is on.</> :
      <>The inbox only keeps links your team adds, so you can shortlist, dismiss or import them. Nothing is monitored, fetched or processed. Everyone in this {tenantWord} can see the links.</>}</p>
    {error ? <p className="trends-error" role="alert">{error}</p> : null}
    <div><FormButton variant="primary" loading={pending} onClick={() => void turnOn()}>Turn on Trends inbox</FormButton></div>
  </section>;
}

/** An unobtrusive admin control. Links the team added are kept. */
export function TrendsTurnOff({ locationId, settingsVersion, monitoring = false }: { locationId: string; settingsVersion: number; monitoring?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function turnOff() {
    setPending(true); setError("");
    const result = await trendsApi<{ enabled: boolean; version: number }>(locationId, "settings", { method: "POST", body: { enabled: false, expectedVersion: settingsVersion } });
    setPending(false);
    if (result.ok) { setOpen(false); router.refresh(); return; }
    setError(result.status === 409 ? "A teammate changed this setting. Reload the page to see the latest." : result.error);
  }
  return <div className="trends-footer">
    <AlertDialog open={open} onOpenChange={next => { setOpen(next); if (!next) setError(""); }}>
      <AlertDialogTrigger asChild><FormButton variant="link" size="sm">Turn off Trends</FormButton></AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Turn off Trends?</AlertDialogTitle>
          <AlertDialogDescription>The inbox is hidden for everyone until an admin turns it on again. The links your team added and their decisions are kept.{monitoring ? " Scheduled Trends checks stop until Trends is on again." : ""}</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? <p className="trends-error" role="alert">{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <FormButton variant="danger" loading={pending} onClick={() => void turnOff()}>Turn off Trends</FormButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
