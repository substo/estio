"use client";
import { useEffect, useId, useState } from "react";
import { WEB_RESEARCH_UNAVAILABLE } from "@/lib/studio/knowledge-consumer-policy";
import { useStudioTenantHeaders } from "./studio-tenant-context";

export function useInternetResearch(locationId: string, workflow: "text" | "video", active = true) {
  const tenant = useStudioTenantHeaders()["X-Studio-Tenant"];
  const key = active ? `${locationId}:${workflow}` : null;
  const [readyKey, setReadyKey] = useState<string | null>(null);
  useEffect(() => {
    if (!key) return;
    const request = new AbortController();
    void fetch(`/api/studio/knowledge/research-readiness?workflow=${workflow}`, {
      headers: { "X-Studio-Tenant": tenant }, signal: request.signal, cache: "no-store",
    }).then(async response => {
      const ready = response.ok && (await response.json()).ready === true;
      if (!request.signal.aborted) setReadyKey(ready ? key : null);
    }).catch(() => { if (!request.signal.aborted) setReadyKey(null); });
    return () => request.abort();
  }, [key, tenant, workflow]);
  return key !== null && readyKey === key;
}

export function InternetResearchToggle({ ready, paid, disabled, checked, onChange, name }: {
  ready: boolean; paid?: boolean; disabled?: boolean; checked?: boolean; onChange?: (checked: boolean) => void; name?: string;
}) {
  const id = useId();
  const reason = paid ? "Choose a paired Mac route to use internet research." : ready ? null : WEB_RESEARCH_UNAVAILABLE;
  return <div className="text-xs">
    <label className="inline-flex min-h-8 items-center gap-2">
      <input type="checkbox" name={name} checked={checked} onChange={onChange ? e => onChange(e.target.checked) : undefined}
        disabled={disabled || Boolean(reason)} aria-describedby={reason ? id : undefined} /> Use internet research
    </label>
    {reason && <p id={id} className="text-muted-foreground">{reason}</p>}
  </div>;
}
