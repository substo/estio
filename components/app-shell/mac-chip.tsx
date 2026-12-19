"use client";

import { useAuth } from "@clerk/nextjs";
import { Close as PopoverClose } from "@radix-ui/react-popover";
import { Monitor, X } from "lucide-react";
import { Suspense, use, useCallback, useEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form/button";
import type { ProductKey } from "@/components/product-switcher";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { InitialMacStatus, MacStatus } from "@/lib/studio/workspace/mac-status";

const display = {
  connected: { label: "Mac connected", detail: "A paired Mac is connected. Check Devices for task setup.", dot: "bg-[var(--form-added)]" },
  offline: { label: "Mac offline", detail: "Open Studio Companion on your Mac.", dot: "bg-[var(--form-notice)]" },
  unpaired: { label: "No Mac paired", detail: "Pair your Mac in Devices.", dot: "bg-[var(--form-muted)]" },
} as const;

type Check = { kind: "pending" } | { kind: "error"; message: string } | { kind: "report"; status: MacStatus };

function failure(code: number): Check {
  const message = code === 409 || code === 400 ? "The selection changed. Reload this page before checking again."
    : code === 401 || code === 403 ? "Check that you are signed in with your own admin account. Reload this page."
    : "Could not read Mac status. Recheck to try again.";
  return { kind: "error", message };
}

type ChipScope = { locationId: string; product: ProductKey; sessionId: string };

export function MacStatusSlot({ snapshot, ...scope }: ChipScope & { snapshot: Promise<InitialMacStatus> }) {
  const { isLoaded, sessionId, actor } = useAuth();
  if (isLoaded && (sessionId !== scope.sessionId || actor)) return null;
  return <Popover modal>
    <Suspense fallback={<MacChip {...scope} initial="loading" />}>
      <MacStatusSnapshot {...scope} snapshot={snapshot} />
    </Suspense>
  </Popover>;
}

function MacStatusSnapshot({ snapshot, ...scope }: ChipScope & { snapshot: Promise<InitialMacStatus> }) {
  const initial = use(snapshot);
  return initial === null ? null : <MacChip {...scope} initial={initial} />;
}

function initialCheck(initial: MacStatus | "unavailable" | "loading"): Check {
  if (initial === "loading") return { kind: "pending" };
  if (initial === "unavailable") return failure(0);
  return { kind: "report", status: initial };
}

function MacChip({ initial, locationId, product, sessionId }: ChipScope & { initial: MacStatus | "unavailable" | "loading" }) {
  const [check, setCheck] = useState<Check>(() => initialCheck(initial));
  const active = useRef<AbortController | null>(null);

  const recheck = useCallback(async () => {
    if (initial === "loading" || active.current || document.visibilityState === "hidden") return;
    const controller = new AbortController();
    active.current = controller;
    setCheck({ kind: "pending" });
    const started = Date.now();
    const timeout = window.setTimeout(() => {
      controller.abort();
      active.current = null;
      setCheck(failure(0));
    }, 10_000);
    controller.signal.addEventListener("abort", () => window.clearTimeout(timeout), { once: true });
    try {
      const response = await fetch("/studio/mac-status/api", {
        signal: controller.signal, cache: "no-store",
        headers: { "X-Studio-Tenant": locationId, "X-Studio-Session": sessionId },
      });
      if (controller.signal.aborted) return;
      if (!response.ok || response.redirected) {
        setCheck(failure(response.redirected ? 401 : response.status));
        return;
      }
      const status: MacStatus = await response.json();
      if (controller.signal.aborted) return;
      if (!Object.hasOwn(display, status.state) || !Number.isFinite(status.checkedAt) || !Number.isFinite(status.expiresAt)
        || status.expiresAt <= status.checkedAt) throw new Error("Invalid Mac snapshot");
      // Use the server's validity window with the local request start. This accounts
      // for network time without relying on matching server and browser clocks.
      setCheck({ kind: "report", status: {
        state: status.state, checkedAt: started, expiresAt: started + (status.expiresAt - status.checkedAt),
      } });
    } catch {
      if (!controller.signal.aborted) setCheck(failure(0));
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) active.current = null;
    }
  }, [initial, locationId, sessionId]);

  useEffect(() => {
    if (initial === "loading") return;
    setCheck(initialCheck(initial));
    function abort() {
      active.current?.abort();
      active.current = null;
    }
    function hide() {
      abort();
      setCheck({ kind: "pending" });
    }
    function visibility() {
      if (document.visibilityState === "hidden") hide();
      else void recheck();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) visibility();
    }
    if (document.visibilityState === "hidden") hide();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      abort();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, [initial, recheck]);

  useEffect(() => {
    if (check.kind !== "report") return;
    const { checkedAt, expiresAt } = check.status;
    const remaining = Math.min(expiresAt - Date.now(), expiresAt - checkedAt);
    if (remaining <= 0) {
      void recheck();
      return;
    }
    const timer = window.setTimeout(recheck, remaining);
    return () => window.clearTimeout(timer);
  }, [check, recheck]);

  const status = check.kind === "report" ? display[check.status.state] : null;
  const pending = check.kind === "pending";
  const label = status?.label ?? (pending ? "Checking Mac…" : "Mac status unavailable");
  return (
    <>
      <PopoverTrigger type="button" className="relative inline-flex size-10 shrink-0 items-center justify-center gap-2 rounded-full hover:bg-form-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-form-accent xl:w-auto xl:px-2" aria-label={label} title={label}>
        <Monitor className="size-4" aria-hidden />
        {status && <span aria-hidden className={`absolute right-1 top-1 size-2 rounded-full xl:static ${status.dot}`} />}
        <span aria-hidden className="hidden text-sm xl:inline">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="max-h-[var(--radix-popover-content-available-height)] w-[min(20rem,calc(100vw-1rem))] space-y-3 overflow-y-auto text-sm" aria-label="Mac status">
        <div role="status" aria-atomic="true" className="space-y-2">
          <p className="font-semibold">{label}</p>
          {status && <p>{status.detail}</p>}
          {check.kind === "error" && <p>{check.message}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <FormButton type="button" size="sm" aria-disabled={pending} onClick={recheck}>Recheck</FormButton>
          <a href={`/settings/computer?from=${product}`} className="fm-link">Open Devices</a>
          <PopoverClose asChild>
            <FormButton type="button" variant="ghost" size="icon-sm" className="ml-auto" aria-label="Close Mac status"><X aria-hidden /></FormButton>
          </PopoverClose>
        </div>
      </PopoverContent>
    </>
  );
}
