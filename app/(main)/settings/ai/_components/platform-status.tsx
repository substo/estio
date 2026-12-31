import Link from "next/link";
import { CheckCircle2, CircleDashed } from "lucide-react";
import { CAPABILITY_LABELS, CONNECTIONS, platformsFor, type Capability, type ConnectionId, type ConnectionPrefsMap } from "@/lib/studio/ai/connections";
import type { ConnectionState } from "@/lib/studio/ai/connections-store";

/** The same list at the top of every type's page: which platforms can make this, and which of them are connected and switched on. Keys are added on AI providers. */
export function PlatformStatus({ capabilities, states, prefs }: { capabilities: Capability[]; states: ConnectionState[]; prefs: ConnectionPrefsMap }) {
  const connected = Object.fromEntries(states.map(s => [s.id, Boolean(s.hint)])) as Partial<Record<ConnectionId, boolean>>;
  const rows = [...new Map(capabilities.flatMap(c => platformsFor(c, connected, prefs).map(p => [p.id, { ...p, caps: capabilities.filter(k => CONNECTIONS[p.id].supports.includes(k)) }] as const))).values()];
  const ready = rows.filter(r => r.connected && r.caps.some(c => platformsFor(c, connected, prefs).find(p => p.id === r.id)?.enabled)).length;
  return <section aria-label="Platforms" className="fm-set-card">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="fm-set-title">Platforms</h2>
      <p className="fm-meta">{ready} ready · <Link href="/settings/ai/connections" className="fm-link">Manage AI providers</Link></p></div>
    <ul className="divide-y">{rows.map(r => { const off = r.connected && !r.caps.some(c => platformsFor(c, connected, prefs).find(p => p.id === r.id)?.enabled);
      return <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
        {r.connected && !off ? <CheckCircle2 aria-hidden className="h-4 w-4 text-form-added-text" /> : <CircleDashed aria-hidden className="h-4 w-4 text-muted-foreground" />}
        <span className="min-w-40 font-medium">{CONNECTIONS[r.id].label}</span>
        <span className="text-xs text-muted-foreground">{r.caps.map(c => CAPABILITY_LABELS[c]).join(" · ")}</span>
        <span className="ml-auto text-xs">{!r.connected ? <Link href={`/settings/ai/connections#${r.id}`} className="fm-link">Needs a key: add it</Link>
          : off ? <Link href={`/settings/ai/connections#${r.id}`} className="text-form-notice hover:underline">Switched off for this: turn it on</Link>
          : <span className="text-form-added-text">Connected</span>}</span>
      </li>; })}</ul>
  </section>;
}
