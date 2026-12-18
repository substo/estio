import { FormButton } from "@/components/form";
import { SettingsCard } from "@/app/(main)/settings/_components/settings-ui";
import type { ProviderCardData, ShareableConnection, TrendsCardsData } from "@/lib/studio/trends/connections/page-data";

const dateText = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : null);

/** One short sentence for the `?trends=` result word. */
export function trendsStatusMessage(status: string | undefined, tenant = "location"): { ok: boolean; text: string } | null {
  if (!status) return null;
  const [provider, outcome] = status.split("-", 2) as [string, string];
  const name = provider === "meta" ? "Meta" : provider === "tiktok" ? "TikTok" : null;
  const messages: Record<string, { ok: boolean; text: string }> = {
    connected: { ok: true, text: `${name} connected to your profile.` },
    removed: { ok: true, text: `Saved ${name} access removed from this profile. Its team shares were stopped.` },
    shared: { ok: true, text: `Shared with the ${tenant}.` },
    unshared: { ok: true, text: `Stopped sharing with the ${tenant}.` },
  };
  if (name && outcome === "connected") return messages.connected;
  if (name && outcome === "removed") return messages.removed;
  if (status === "shared" || status === "unshared") return messages[status];
  if (status === "share-failed") return { ok: false, text: `Could not change sharing. Reconnect the account and check that you still belong to the ${tenant}.` };
  const failures: Record<string, string> = {
    "not-configured": `${name} is not configured on this server.`,
    "consent-required": "Tick the consent box before connecting.",
    "invalid-state": "The sign-in link expired or was already used. Start again.",
    "consent-missing": `${name} did not grant any permission. Connect again and allow access.`,
    unavailable: `${name} is not reachable right now. Try again shortly.`,
    "not-removed": "Could not remove the saved access. Try again.",
  };
  return name ? { ok: false, text: failures[outcome] ?? `Could not connect ${name}. Try again from your own account.` } : null;
}

function Status({ card }: { card: ProviderCardData }) {
  if (!card.summary.configured) return <span className="fm-tag">Not configured</span>;
  if (card.stored?.status === "needs_reconnect") return <span className="fm-tag fm-tag--warn">Needs reconnect</span>;
  if (card.stored) return <span className="fm-tag fm-tag--ok">Connected</span>;
  return <span className="fm-tag">Not connected</span>;
}

function ProviderCard({ id, title, help, card, base, consent, connectLabel }: { id: string; title: string; help: string; card: ProviderCardData; base: string; consent: string; connectLabel: string }) {
  const { summary, stored } = card;
  return <SettingsCard id={id} title={title} help={help}>
    <div className="fm-set-row">
      <div className="fm-set-text">
        <p><Status card={card} />{summary.configured && summary.approval === "pending" ? <> <span className="fm-tag">Provider approval pending</span></> : null}</p>
        {!summary.configured ? <p className="fm-meta">The provider app is not configured on this server. Nothing can be connected until it is.</p> : null}
        {summary.configured && summary.approval === "pending" ? <p className="fm-meta">The provider has not approved this app for production use. Only accounts the provider lists as testers can connect, and Trends stays blocked until approval is recorded.</p> : null}
        {stored ? <>
          <p className="fm-meta">Connected {dateText(stored.connectedAt)}{stored.refreshExpiresAt ?? stored.expiresAt ? `; access ends ${dateText(stored.refreshExpiresAt ?? stored.expiresAt)}` : ""}.</p>
          {stored.accounts.length ? <p className="fm-meta">Accounts: {stored.accounts.map(a => a.username ? `@${a.username}` : a.name ?? a.id).join(", ")}</p>
            : <p className="fm-meta">No professional account was found. Link an Instagram professional account to a Page and reconnect.</p>}
          <p className="fm-meta">Granted: {stored.grantedScopes.length ? stored.grantedScopes.join(", ") : "nothing"}</p>
        </> : null}
      </div>
    </div>
    {card.ready ? <form action={`${base}/start`} method="post" className="space-y-3">
      <label className="flex gap-2 text-sm"><input type="checkbox" name="consent" value="yes" required />{consent}</label>
      <FormButton type="submit" variant="primary">{stored ? `Reconnect ${connectLabel}` : `Connect ${connectLabel}`}</FormButton>
    </form> : null}
    {stored ? <form action={`${base}/remove`} method="post" className="space-y-3">
      <FormButton type="submit" variant="ghost">Remove connection</FormButton>
      <p className="fm-meta">Removal deletes the saved access and stops sharing with every team. Your posts and notes stay available. To revoke the app at the provider, use the provider&apos;s own account settings.</p>
    </form> : null}
  </SettingsCard>;
}

function ShareRow({ item, tenants }: { item: ShareableConnection; tenants: string }) {
  return <details className="fm-set-row">
    <summary className="fm-h4" style={{ cursor: "pointer" }}>{item.label}{item.locations.some(l => l.state === "shared") ? <> <span className="fm-tag fm-tag--ok">Shared</span></> : null}</summary>
    {item.locations.length ? <ul className="space-y-2" style={{ listStyle: "none", padding: 0, marginTop: "0.5rem" }}>
      {item.locations.map(({ location, state }) => <li key={location.id} className="flex flex-wrap items-center gap-2">
        <span className="fm-meta" style={{ minWidth: 0, overflowWrap: "anywhere" }}>{location.name}{state === "stale" ? " (connection changed: share again)" : ""}</span>
        <form action="/account/connections/trends-sharing" method="post">
          <input type="hidden" name="connectionId" value={item.connectionId} />
          <input type="hidden" name="locationId" value={location.id} />
          <input type="hidden" name="share" value={state === "shared" ? "no" : "yes"} />
          <FormButton type="submit" variant={state === "shared" ? "ghost" : "secondary"} size="sm" aria-label={`${state === "shared" ? "Stop sharing" : "Share"} ${item.label} with ${location.name}`}>{state === "shared" ? "Stop sharing" : state === "stale" ? "Share again" : "Share"}</FormButton>
        </form>
      </li>)}
    </ul> : <p className="fm-meta">You have no memberships in these {tenants}.</p>}
  </details>;
}

export function TrendsConnectionCards({ data, status, brand, tenant, tenants, tenantsTitle }: { data: TrendsCardsData; status: string | undefined; brand: string; tenant: string; tenants: string; tenantsTitle: string }) {
  const message = trendsStatusMessage(status, tenant);
  return <>
    {message ? <p role={message.ok ? "status" : "alert"} className={message.ok ? "fm-set-status" : "fm-set-status fm-set-status--error"}>{message.text}</p> : null}
    <ProviderCard id="meta-trends" title="Meta · Instagram and Facebook" card={data.meta} base="/account/connections/meta-trends" connectLabel="Meta"
      help={`Read access to your Instagram professional account and Facebook Pages for Studio Trends. Share it with a ${tenant} to let its admins use it for monitoring.`}
      consent={`I authorize ${brand} to read my Instagram professional account and Facebook Pages for Studio Trends.`} />
    <ProviderCard id="tiktok-trends" title="TikTok" card={data.tiktok} base="/account/connections/tiktok-trends" connectLabel="TikTok"
      help={`Read access to your TikTok profile and videos. Share it with a ${tenant} to let its admins use it for monitoring when a verified match is available.`}
      consent={`I authorize ${brand} to read my TikTok profile and videos for Studio Trends.`} />
    {data.shareables.length ? <SettingsCard id="trends-sharing" title={`Share with ${tenantsTitle}`}
      help={`Only you can share your connections. Admins can use them for approved monitoring after you share them with a ${tenant}. You can stop sharing at any time.`}>
      {data.shareables.map(item => <ShareRow key={item.connectionId} item={item} tenants={tenants} />)}
    </SettingsCard> : null}
  </>;
}
