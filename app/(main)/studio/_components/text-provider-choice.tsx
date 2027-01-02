"use client";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { useEffect, useId, useState } from "react";
import type { StudioTextProvider } from "@/lib/studio/text-provider";
import { useStudioTenantHeaders } from "./studio-tenant-context";
type Readiness = Record<StudioTextProvider, { ready: boolean; reason: string; label?: string }>;
export function StudioTextProviderChoice({ provider, onChange, fullSource = false, videoTemplate = false, sourceAssist = false, selectedIdea = false, stagedCreation = false, studioAgent = false, compact = false }: { provider: StudioTextProvider; onChange: (value: StudioTextProvider) => void; fullSource?: boolean; videoTemplate?: boolean; sourceAssist?: boolean; selectedIdea?: boolean; stagedCreation?: boolean; studioAgent?: boolean; compact?: boolean }) {
  const selectId = useId();
  const headers = useStudioTenantHeaders();
  const tenant = headers["X-Studio-Tenant"];
  const [state, setState] = useState<Readiness | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { const controller = new AbortController(); setState(null); setFailed(false);
    void fetch(studioAgent ? "/studio/ai-capabilities/api?workflow=studio_agent" : stagedCreation ? "/studio/ai-capabilities/api?workflow=staged_creation" : selectedIdea ? "/studio/ai-capabilities/api?workflow=selected_idea" : sourceAssist ? "/studio/ai-capabilities/api?workflow=source_assist" : videoTemplate ? "/studio/ai-capabilities/api?workflow=video_template" : fullSource ? "/studio/ai-capabilities/api?workflow=knowledge_outline" : "/studio/ai-capabilities/api", { headers: { "X-Studio-Tenant": tenant }, cache: "no-store", signal: controller.signal })
      .then(r => r.ok ? r.json() : Promise.reject(new Error("unavailable"))).then(setState).catch(error => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [tenant, fullSource, videoTemplate, sourceAssist, selectedIdea, stagedCreation, studioAgent]);
  const choices = <>
    <option value="location_order">Location AI order</option>
    <option value="subscription">My Mac subscription (Codex or Claude)</option>
    <option value="openai">{state?.openai.label ?? "Location OpenAI API (paid)"}</option>
  </>;
  const status = state?.[provider]?.reason ?? (failed ? "Could not check readiness. The server will check when you submit." : "Checking readiness…");
  if (compact) return <div className="fm-meta flex flex-wrap items-center gap-2">
    <label className="sr-only" htmlFor={selectId}>Process with</label>
    <select id={selectId} className="fm-field max-w-full" value={provider}
      onChange={e => onChange(e.target.value as StudioTextProvider)}>{choices}</select>
    <span role="status" className={state?.[provider]?.ready === false ? "fm-note" : "fm-meta"}>{status}</span>
  </div>;
  return <div className="grid gap-2">
    <label className="fm-label">Process with<select className="fm-field" value={provider}
      onChange={e => onChange(e.target.value as StudioTextProvider)}>{choices}</select></label>
    <p role="status" className={state?.[provider]?.ready === false ? "fm-note" : "fm-meta"}>{status}</p>
    <p className="fm-meta">{provider === "location_order"
      ? "Follows the order set by a Location admin. A paid step uses the Location budget."
      : provider === "subscription"
        ? "Uses your Codex or Claude subscription on this Mac, never a paid API. If the first one is at its limit, the other runs instead and this page says so. The preferred one and its model are set in Computer settings."
        : fullSource
          ? "Each batch reserves $0.01 and settles metered usage. A full extraction can use up to 48 batches."
          : "Reserves $0.01 and settles metered usage. An uncertain outcome retains the hold for review."}</p>
    {provider === "subscription" ? <a className="fm-link" href={DEVICE_ROUTES.computer}>Computer settings</a>
      : provider === "openai" ? <a className="fm-link" href="/settings/connections/openai">OpenAI API</a>
      : <a className="fm-link" href="/settings/ai">AI settings</a>}
  </div>;
}
