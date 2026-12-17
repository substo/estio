"use client";
import Link from "next/link";
import { Monitor } from "lucide-react";
import { useEffect, useState } from "react";
import { FormButton } from "@/components/form/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { MacStatus } from "@/lib/studio/workspace/mac-status";

const dot = { ok: "bg-[var(--form-added)]", warn: "bg-[var(--form-notice)]", off: "bg-[var(--form-muted)]" } as const;

export function MacChip({ locationId }: { locationId: string }) {
  const [status, setStatus] = useState<MacStatus | null>(null);
  const [pending, setPending] = useState(true);
  const [revision, recheck] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => recheck(value => value + 1);
    setPending(true);
    fetch("/studio/mac-status/api", { signal: controller.signal, cache: "no-store", headers: { "X-Studio-Tenant": locationId } })
      .then(async response => {
        if (!response.ok) throw new Error();
        const report: MacStatus = await response.json();
        if (!controller.signal.aborted) setStatus(report);
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus({ tone: "off", label: "Mac status unavailable", detail: "Check your connection and try again.", href: null });
      })
      .finally(() => { if (!controller.signal.aborted) setPending(false); });
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); window.removeEventListener("focus", refresh); };
  }, [locationId, revision]);

  const label = status?.label ?? "Checking Mac…";
  return (
    <Popover onOpenChange={open => { if (open && !pending) recheck(value => value + 1); }}>
      <PopoverTrigger type="button" className="relative inline-flex size-9 shrink-0 items-center justify-center gap-2 rounded-full hover:bg-accent xl:w-auto xl:px-2" aria-label={label} title={label}>
        <Monitor className="size-4" aria-hidden />
        <span aria-hidden className={`absolute right-1 top-1 size-2 rounded-full xl:static ${dot[status?.tone ?? "off"]}`} />
        <span aria-hidden className="hidden max-w-36 truncate text-sm xl:inline">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="space-y-2 text-sm" aria-label="Mac status">
        <p role="status" className="font-semibold">{label}</p>
        <p>{status?.detail}</p>
        <div className="flex flex-wrap items-center gap-3">
          <FormButton type="button" size="sm" loading={pending} onClick={() => recheck(value => value + 1)}>{pending ? "Checking…" : "Recheck"}</FormButton>
          <Link href={status?.href ?? "/settings/computer?from=studio"} className="fm-link">Open Devices</Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
