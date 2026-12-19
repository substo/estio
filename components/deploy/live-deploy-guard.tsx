"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowUpCircle } from "lucide-react";
import { isStaleAction } from "@/lib/runtime/stale-action";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

const UpdateSlot = createContext<((node: HTMLDivElement | null) => void) | null>(null);

// The document owns the original build and the single polling loop. The shared
// CRM/Studio header can remount when the workspace changes.
export function AppUpdateSlot() {
  const ref = useContext(UpdateSlot);
  return <div ref={ref} className="shrink-0 empty:hidden" />;
}

export function LiveDeployGuard({ initialBuildId, children }: { initialBuildId: string | null; children: ReactNode }) {
  const baseline = useRef(initialBuildId);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [available, setAvailable] = useState(false);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (isStaleAction(event.error) || isStaleAction(event.message)) setStale(true);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      if (isStaleAction(event.reason)) setStale(true);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  useEffect(() => {
    const build = baseline.current;
    if (!slot || !build) return;
    let pending: AbortController | null = null;
    let lastCheck = 0;
    const check = async (handoff = false) => {
      if (document.hidden || !navigator.onLine || pending || (!handoff && Date.now() - lastCheck < 5_000)) return;
      lastCheck = Date.now();
      const request = new AbortController();
      pending = request;
      const timeout = window.setTimeout(() => request.abort(), 8_000);
      try {
        const response = await fetch("/api/app-update", {
          cache: "no-store", mode: "same-origin", redirect: "error", signal: request.signal,
          headers: { "X-App-Build": build },
        });
        if (response.status !== 200) return;
        const data = await response.json();
        if (!request.signal.aborted && typeof data?.update === "boolean") setAvailable(data.update);
      } catch {
        // A failed check is not evidence that a different build is available.
      } finally {
        window.clearTimeout(timeout);
        pending = null;
      }
    };
    const resume = () => void check();
    const reconnect = () => void check(true);
    resume();
    const timer = window.setInterval(resume, 60_000 + Math.floor(Math.random() * 10_000));
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", reconnect);
    window.addEventListener("app-handoff", reconnect);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("app-handoff", reconnect);
    };
  }, [slot]);

  const notice = <UpdateNotice stale={stale} />;
  return (
    <UpdateSlot.Provider value={setSlot}>
      {children}
      {(available || stale) && (slot ? createPortal(notice, slot) : (
        <div className="fixed bottom-4 right-4 z-40">{notice}</div>
      ))}
    </UpdateSlot.Provider>
  );
}

function UpdateNotice({ stale }: { stale: boolean }) {
  const label = stale ? "Refresh needed" : "Update ready";
  return (
    <AlertDialog>
      <span className="sr-only" role="status">{label}</span>
      <AlertDialogTrigger asChild>
        <button type="button" aria-label={label} title={label}
          className="inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full bg-form-soft px-2 text-sm font-medium text-form-ink hover:bg-form-soft-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 xl:px-3">
          <ArrowUpCircle className="text-form-accent" aria-hidden size={18} />
          <span className="hidden xl:inline">{label}</span>
        </button>
      </AlertDialogTrigger>
      <AlertDialogContent className="form-bridge w-[calc(100%-2rem)] max-w-sm rounded-2xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{stale ? "Refresh before you continue" : "Update this tab?"}</AlertDialogTitle>
          <AlertDialogDescription>
            {stale
              ? "Copy any unsaved edits before refreshing. Check whether your last action completed before trying again."
              : "Save your work first. Refreshing this tab loads the latest version and can discard unsaved changes."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Later</AlertDialogCancel>
          <AlertDialogAction onClick={() => window.location.reload()}>Refresh tab</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
