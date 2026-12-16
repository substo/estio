"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { FormButton } from "@/components/form/button";
import type { MacStatus } from "@/lib/studio/workspace/mac-status";

const dot = { ok: "bg-[var(--form-added)]", warn: "bg-[var(--form-notice)]", off: "bg-[var(--form-muted)]" } as const;
/** Names exactly what the Mac is missing and offers a Recheck that re-reads the device report. */
export function MacChip({ status }: { status: MacStatus }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <details className="relative">
      <summary className="fm-btn fm-btn--surface cursor-pointer list-none">
        <span aria-hidden className={`h-2 w-2 rounded-full ${dot[status.tone]}`} /><span>{status.label}</span>
      </summary>
      <div className="fm-body absolute right-0 z-30 mt-1 w-72 space-y-2 rounded-[var(--form-radius-field)] bg-[var(--form-surface)] p-3 shadow-[var(--form-shadow-floating)]">
        <p>{status.detail}</p>
        <div className="flex flex-wrap items-center gap-3">
          <FormButton size="sm" loading={pending} onClick={() => start(() => router.refresh())}>{pending ? "Checking…" : "Recheck"}</FormButton>
          {status.href ? <Link href={status.href} className="fm-link">Open Devices</Link> : null}
        </div>
      </div>
    </details>
  );
}
