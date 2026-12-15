"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FormButton } from "@/components/form/button";
import type { BinKind } from "@/lib/studio/bin-policy";
import { restoreItemAction } from "../bin-actions";

export function BinRestoreButton({ locationId, kind, id, name }: { locationId: string; kind: BinKind; id: string; name: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return <span style={{ display: "inline-flex", flexDirection: "column", gap: "0.25rem" }}>
    <FormButton size="sm" loading={pending} aria-label={`Restore ${name}`} onClick={() => start(async () => { setError(null); const r = await restoreItemAction(locationId, kind, id); if (!r.ok) setError(r.error); else { document.getElementById("studio-bin-title")?.focus(); router.refresh(); } })}>{pending ? "Restoring…" : "Restore"}</FormButton>
    {error ? <span role="alert" className="fm-note">{error}</span> : null}
  </span>;
}
