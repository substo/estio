"use client";
import { Close as PopoverClose } from "@radix-ui/react-popover";
import { Monitor, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form/button";
import type { ProductKey } from "@/components/product-switcher";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { MacStatus } from "@/lib/studio/workspace/mac-status";

const dot = { ok: "bg-[var(--form-added)]", warn: "bg-[var(--form-notice)]", off: "bg-[var(--form-muted)]" } as const;
type Check = { kind: "idle" | "pending" } | { kind: "error"; message: string } | { kind: "report"; status: MacStatus };

function failure(code: number): Check {
  const message = code === 409 || code === 400 ? "The selection changed. Reload this page before checking again."
    : code === 401 || code === 403 ? "Check that you are signed in with your own admin account. Reload this page."
    : "Could not read Mac status. Check your connection and recheck.";
  return { kind: "error", message };
}

export function MacChip({ locationId, product }: { locationId: string; product: ProductKey }) {
  const [check, setCheck] = useState<Check>({ kind: "idle" });
  const active = useRef<AbortController | null>(null);
  const expiry = useRef<number | undefined>(undefined);

  useEffect(() => {
    function clear() {
      active.current?.abort();
      active.current = null;
      window.clearTimeout(expiry.current);
    }
    function reset() {
      clear();
      setCheck({ kind: "idle" });
    }
    document.addEventListener("visibilitychange", reset);
    window.addEventListener("pagehide", reset);
    return () => {
      clear();
      document.removeEventListener("visibilitychange", reset);
      window.removeEventListener("pagehide", reset);
    };
  }, [locationId]);

  async function recheck() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    window.clearTimeout(expiry.current);
    setCheck({ kind: "pending" });
    const started = Date.now();
    const timeout = window.setTimeout(() => {
      controller.abort();
      active.current = null;
      setCheck(failure(0));
    }, 10000);
    controller.signal.addEventListener("abort", () => window.clearTimeout(timeout), { once: true });
    try {
      const response = await fetch("/studio/mac-status/api", {
        signal: controller.signal, cache: "no-store", headers: { "X-Studio-Tenant": locationId },
      });
      if (controller.signal.aborted) return;
      if (!response.ok || response.redirected) {
        setCheck(failure(response.redirected ? 401 : response.status));
        return;
      }
      const status: MacStatus = await response.json();
      if (controller.signal.aborted) return;
      if (!Object.hasOwn(dot, status.tone) || typeof status.label !== "string" || typeof status.detail !== "string"
        || typeof status.text !== "string" || !Number.isFinite(status.validForMs)) throw new Error();
      const remaining = status.validForMs - (Date.now() - started);
      if (remaining <= 0) return setCheck({ kind: "error", message: "The report expired. Recheck Mac status." });
      setCheck({ kind: "report", status });
      expiry.current = window.setTimeout(() => setCheck({ kind: "idle" }), remaining);
    } catch {
      if (!controller.signal.aborted) setCheck(failure(0));
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) active.current = null;
    }
  }

  const pending = check.kind === "pending";
  const status = check.kind === "report" ? check.status : null;
  const label = status?.label ?? (pending ? "Checking Mac…" : check.kind === "error" ? "Mac status unavailable" : "Mac status");
  return (
    <Popover modal onOpenChange={open => {
      if (open) void recheck();
      else if (active.current) {
        active.current.abort();
        active.current = null;
        setCheck({ kind: "idle" });
      }
    }}>
      <PopoverTrigger type="button" className="relative inline-flex size-10 shrink-0 items-center justify-center gap-2 rounded-full hover:bg-form-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-form-accent xl:w-auto xl:px-2" aria-label={label} title={label}>
        <Monitor className="size-4" aria-hidden />
        {status && <span aria-hidden className={`absolute right-1 top-1 size-2 rounded-full xl:static ${dot[status.tone]}`} />}
        <span aria-hidden className="hidden text-sm xl:inline">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="max-h-[var(--radix-popover-content-available-height)] w-[min(20rem,calc(100vw-1rem))] space-y-3 overflow-y-auto text-sm" aria-label="Mac status">
        <div role="status" aria-atomic="true" className="space-y-2">
          <p className="font-semibold">{label}</p>
          {status && <><p>{status.detail}</p><p>{status.text}</p></>}
          {check.kind === "error" && <p>{check.message}</p>}
          {check.kind === "idle" && <p>Recheck to see the latest report.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <FormButton size="sm" aria-disabled={pending} onClick={recheck}>{pending ? "Checking…" : "Recheck"}</FormButton>
          {status && <a href={`/settings/computer?from=${product}`} className="fm-link">Open Devices</a>}
          <PopoverClose asChild>
            <FormButton variant="ghost" size="icon-sm" className="ml-auto" aria-label="Close Mac status"><X aria-hidden /></FormButton>
          </PopoverClose>
        </div>
      </PopoverContent>
    </Popover>
  );
}
