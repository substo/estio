import Link from "next/link";
import { providerHref, providerPages } from "@/lib/settings/connection-pages";
import { CAPABILITY_LABELS, offersFor, platformsFor, type Capability, type ConnectionId, type ConnectionPrefsMap } from "@/lib/studio/ai/connections";
import type { ConnectionState } from "@/lib/studio/ai/connections-store";

/** Count only providers with a usable model for the task. Key status lives in Connections. */
export function PlatformStatus({ capabilities, states, prefs }: { capabilities: Capability[]; states: ConnectionState[]; prefs: ConnectionPrefsMap }) {
  const connected = Object.fromEntries(states.map(s => [s.id, Boolean(s.hint)])) as Partial<Record<ConnectionId, boolean>>;
  const available = capabilities.map(capability => ({
    capability, offers: new Set(offersFor(capability, connected, prefs).map(item => item.platform)),
  }));
  const ids = [...new Set(capabilities.flatMap(c => platformsFor(c, connected, prefs).map(item => item.id)))];
  const ready = ids.filter(id => available.some(row => row.offers.has(id)));
  return <section aria-label="Model availability" className="fm-set-card">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="fm-set-title">Model availability</h2>
      <Link href="/settings/connections#api-keys" className="fm-link fm-meta">Connections</Link>
    </div>
    <p className="fm-meta">{ready.length} ready · {ready.length ? ready.map(id => providerPages[id].label).join(", ") : "No hosted models available"}</p>
    {capabilities.length > 1 && available.map(({ capability, offers }) =>
      <p className="fm-meta" key={capability}>{CAPABILITY_LABELS[capability]} · {offers.size} available</p>)}
    {ids.some(id => !ready.includes(id)) && <details className="fm-details">
      <summary>Unavailable services ({ids.length - ready.length})</summary>
      <ul>{ids.filter(id => !ready.includes(id)).map(id => <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span>{providerPages[id].label}</span>
        <Link className="fm-link" href={providerHref(id)}>{connected[id] ? "Review allowed models" : "Add API key"}</Link>
      </li>)}</ul>
    </details>}
  </section>;
}
