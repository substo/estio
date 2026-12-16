import Link from "next/link";
import { Laptop } from "lucide-react";
import { getStudioDevices } from "@/lib/studio/devices";
import { summarizeComputerReadiness } from "@/lib/studio/computer-readiness-policy";

/** One honest line about the connected Mac. Failure to read it never blocks the page. */
export async function ComputerReadiness({ locationId }: { locationId: string }) {
  const data = await getStudioDevices(locationId).catch(() => null);
  if (!data) return null;
  const state = summarizeComputerReadiness(data.devices);
  const dot = state.tone === "ready" ? "var(--form-added)" : state.tone === "attention" ? "var(--form-notice)" : "var(--form-muted)";
  return <section aria-label="Connected computer" className="fm-panel" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.4rem 0.75rem" }}>
    <Laptop aria-hidden="true" style={{ width: "1.1rem", height: "1.1rem", flex: "none", color: "var(--form-muted)" }} />
    <span className="fm-dot" aria-hidden="true" style={{ color: dot }} />
    <span className="fm-body" style={{ minWidth: 0, flex: 1 }}><b>{state.label}</b> <span className="fm-meta">{state.detail}</span></span>
    <Link href="/settings/computer?from=studio" className="fm-link">{state.action}</Link>
  </section>;
}
