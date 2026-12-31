"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { DEFAULT_INBOX_FILTERS } from "@/lib/studio/trends/inbox-policy";
import { trendsResultsHref } from "./trends-results";
import type { TrendsScope } from "@/lib/studio/trends/contract";
import type { MonitorCommand, MonitorPreferences } from "@/lib/studio/trends/monitor-policy";
import type { MonitorActionResult, MonitorBoard, MonitorOptions, MonitorRow } from "@/lib/studio/trends/monitor-service";
import { trendsApi } from "./trends-api";

const channels = "/studio/library?view=channels";
const connectionPage = "/settings/connections/social#trends-sharing";
const labels = { active: "Active", draft: "Draft", paused: "Paused", revoked: "Revoked" };
const scopeLabel = { rival_public: "Public account", own_account: "Connected account" };
const platformLabel = { youtube: "YouTube", instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok" };
const dateLabel = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const delta = (value: string) => <time dateTime={value}>{dateLabel(value)}</time>;
const split = (value: string) => value.split(",").map(entry => entry.trim()).filter(Boolean);
const fieldLabel = (name: string) => {
  const words = name.replace(/^media\./, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const readLabel: Record<string, string> = {
  "post.read_public_metrics": "Public counters", "post.read_public_metadata": "Public post details",
  "account.discover_public": "Public posts", "account.read_own_media": "Account posts", "account.read_own_insights": "Account insights (optional)",
};

function Overlap() {
  return <p className="fm-meta">An active <Link className="fm-link" href="/studio/schedules">YouTube discovery schedule</Link> already targets this channel. Both schedules can use provider calls.</p>;
}

function Summary({ row, coverage = false }: { row: MonitorRow; coverage?: boolean }) {
  const { observations, postsTracked, lastObservedAt } = row.coverage;
  const onHold = row.status === "active" && ["feature_disabled", "provider_stopped"].includes(row.issue?.code ?? "");
  return <div className="grid min-w-0 gap-1">
    <p className="fm-meta"><strong>{onHold ? "On hold" : labels[row.status]}</strong>
      {" · "}{platformLabel[row.platform]}{" · "}{scopeLabel[row.scope]}</p>
    {coverage || row.issue?.code === "channel_changed" ? <p className="fm-meta [overflow-wrap:anywhere]">Account {row.externalAccountId}</p> : null}
    {row.issue ? <p className="fm-meta">{row.issue.message}</p> : null}
    {coverage || row.consentVersion > 0 ? <p className="fm-meta">
      {postsTracked} {postsTracked === 1 ? "post" : "posts"} tracked · {observations} retained {observations === 1 ? "observation" : "observations"}
      {lastObservedAt ? <> · Last observation {delta(lastObservedAt)}</> : " · No retained observations"}
      {row.lastSuccessAt ? <> · Last successful check {delta(row.lastSuccessAt)}</> : null}
    </p> : null}
  </div>;
}

export function TrendsMonitorCoverage({ board, error }: { board: MonitorBoard | null; error?: string }) {
  if (!board && !error) return null;
  const rows = board?.monitors ?? [];
  const active = rows.filter(row => row.status === "active" && !["feature_disabled", "provider_stopped"].includes(row.issue?.code ?? "")).length;
  return <details className="fm-panel fm-details">
    <summary>Monitoring coverage{rows.length ? ` · ${active} active` : ""}</summary>
    {error ? <p className="fm-meta" role="alert">{error}</p> : null}
    {!error && !rows.length ? <p className="fm-meta">No monitors yet. <Link className="fm-link" href={channels}>Open Watched channels</Link>.</p> : null}
    {rows.length ? <ul className="grid list-none gap-3 p-0">
      {rows.map(row => <li key={row.id} className="grid min-w-0 gap-1">
        <p className="fm-h4 [overflow-wrap:anywhere]">{row.channelTitle ?? "Unavailable watched channel"}</p><Summary row={row} coverage />
      </li>)}
    </ul> : null}
  </details>;
}

interface WorkspaceProps { locationId: string; locationName: string; tenantWord: string; board: MonitorBoard }

export function WatchedChannelMonitoring({ workspace, channelRecordId, channelTitle, archived }: {
  workspace: WorkspaceProps; channelRecordId: string; channelTitle: string; archived: boolean;
}) {
  const { board, tenantWord } = workspace;
  const rows = board.monitors.filter(row => row.channelRecordId === channelRecordId);
  const scopes = new Set(rows.filter(row => row.status !== "revoked").map(row => row.scope));
  return <div className="grid min-w-0 gap-2 border-t border-form-line pt-2">
    {rows.map(row => <div key={row.id}>
      <Summary row={row} />
      {board.canManage && row.status !== "revoked" ? <MonitorControl {...workspace} channelRecordId={channelRecordId} channelTitle={channelTitle} initial={row} /> : null}
    </div>)}
    {board.enabled && !archived ? <nav className="flex flex-wrap gap-3" aria-label={`Trends for ${channelTitle}`}>
      <Link className="fm-link" prefetch={false} href={trendsResultsHref({ channelRecordId, segment: "recommended", filters: DEFAULT_INBOX_FILTERS })}>Best recent</Link>
      <Link className="fm-link" prefetch={false} href={trendsResultsHref({ channelRecordId, segment: "latest", filters: DEFAULT_INBOX_FILTERS })}>Latest</Link>
    </nav> : null}
    {!board.enabled && !rows.length ? <p className="fm-meta">Turn on Trends to set up monitoring.</p> : null}
    {board.enabled && !board.canManage && !rows.length ? <p className="fm-meta">Ask a {tenantWord} admin to set up monitoring.</p> : null}
    {board.enabled && board.canManage && !archived && scopes.size < 2 ? <MonitorControl {...workspace} channelRecordId={channelRecordId}
      channelTitle={channelTitle} defaultScope={scopes.has("rival_public") ? "own_account" : "rival_public"} /> : null}
  </div>;
}

export function TrendsMonitorSchedules({ workspace }: { workspace: WorkspaceProps }) {
  const { board, tenantWord } = workspace;
  return <section className="fm-panel grid min-w-0 gap-3" aria-label="Trends monitors">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="fm-h3">Trends monitors</h2><Link className="fm-link" href={channels}>Watched channels</Link>
    </div>
    {!board.enabled ? <p className="fm-meta">Trends monitoring is off for this {tenantWord}.</p> : null}
    {!board.monitors.length ? <p className="fm-meta">Choose a watched channel to set up its monitor.</p> : null}
    {board.enabled && !board.canManage ? <p className="fm-meta">A {tenantWord} admin can manage Trends monitors.</p> : null}
    {board.monitors.length ? <ul className="grid list-none gap-3 p-0">{board.monitors.map(row => <li key={row.id} className="grid gap-1 border-b border-form-line pb-3 last:border-0">
      <h3 className="fm-h4 [overflow-wrap:anywhere]">{row.channelTitle ?? "Unavailable watched channel"}</h3>
      <Summary row={row} />
      {row.legacyOverlap ? <Overlap /> : null}
      {board.canManage && row.status !== "revoked" ? <MonitorControl {...workspace} channelRecordId={row.channelRecordId}
        channelTitle={row.channelTitle ?? "Unavailable watched channel"} initial={row} /> : null}
    </li>)}</ul> : null}
    {board.enabled && board.canManage ? <PreferencesControl {...workspace} /> : null}
  </section>;
}

type ControlProps = WorkspaceProps & { channelRecordId: string; channelTitle: string; initial?: MonitorRow; defaultScope?: TrendsScope };

function MonitorControl({ initial, channelTitle, ...props }: ControlProps) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<MonitorRow | undefined>(initial);
  const changed = useRef(false);
  const shown = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  function restoreFocus(event: Event) {
    event.preventDefault();
    trigger.current?.focus();
    if (changed.current) {
      changed.current = false;
      router.refresh();
    }
  }
  function update(row?: MonitorRow) {
    if (row) setCurrent(row);
    changed.current = shown.current;
    if (!shown.current) router.refresh();
  }
  const action = initial ? "Monitor settings" : "Set up monitoring";
  return <FormDialog open={open} onOpenChange={next => { shown.current = next; setOpen(next); }} onCloseAutoFocus={restoreFocus} title={action}
    description={<>{channelTitle} · {props.locationName}</>}
    trigger={<FormButton ref={trigger} size="sm" variant="secondary" aria-label={`${action} for ${channelTitle}`}>{action}</FormButton>}>
    {open ? <MonitorForm {...props} channelTitle={channelTitle} row={current} onChange={update} /> : null}
  </FormDialog>;
}

function MonitorForm({ locationId, locationName, tenantWord, board, channelRecordId, row, defaultScope = "rival_public", onChange }:
  ControlProps & { row?: MonitorRow; onChange(row?: MonitorRow): void }) {
  const [scope, setScope] = useState(row?.scope ?? defaultScope);
  const [connectionId, setConnectionId] = useState(row?.connectionId ?? "");
  const [fields, setFields] = useState<string[]>(row?.fields ?? []);
  const [options, setOptions] = useState<MonitorOptions | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [consent, setConsent] = useState(false);
  const [revoke, setRevoke] = useState(false);
  const sending = useRef(false);
  const editable = board.enabled && (!row || row.status === "paused" || row.status === "draft");
  const needsOptions = editable;
  useEffect(() => {
    if (!needsOptions) return;
    let live = true;
    setLoadingOptions(true);
    setLoadError("");
    void trendsApi<MonitorOptions>(locationId, "monitors", {
      method: "POST", body: { action: "options", channelRecordId, scope, connectionId: connectionId || null } satisfies MonitorCommand,
    }).then(result => {
      if (!live) return;
      setLoadingOptions(false);
      if (result.ok) setOptions(result.data);
      else setLoadError(result.error);
    });
    return () => { live = false; };
  }, [needsOptions, locationId, channelRecordId, scope, connectionId, retry]);

  async function submit(command: MonitorCommand, message: string) {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setError("");
    setNotice("");
    const result = await trendsApi<MonitorActionResult>(locationId, "monitors", { method: "POST", body: command });
    if (!result.ok) {
      setError(result.error);
      sending.current = false; setPending(false);
      return;
    }
    const refreshed = await trendsApi<MonitorBoard>(locationId, "monitors");
    const updated = refreshed.ok ? refreshed.data.monitors.find(item => item.id === result.data.monitorId) : null;
    onChange(updated ?? undefined);
    if (updated) {
      setDirty(false);
      setConsent(false);
      setRevoke(false);
    }
    const { outcome, until } = result.data;
    const when = until ? ` until ${dateLabel(until)}` : "";
    setNotice(outcome === "running" ? "A check is already queued or running." : outcome === "backoff" ? `This monitor is waiting${when}.` :
      outcome === "budget" ? `This monitor reached a call limit and is waiting${when}.` : message);
    if (!updated) setError("The change was saved. Reload the page to see it.");
    sending.current = false; setPending(false);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void submit({
      action: "save", monitorId: row?.id ?? null, expectedVersion: row?.version ?? null, channelRecordId, scope,
      connectionId: connectionId || null, fields, cadenceMinutes: Number(data.get("cadence")), dailyCallBudget: Number(data.get("budget")),
      languages: split(String(data.get("languages"))), markets: split(String(data.get("markets"))), topics: split(String(data.get("topics"))),
    }, "Monitor draft saved.");
  }

  function act(action: "pause" | "resume" | "revoke" | "refresh" | "start", message: string) {
    if (!row) return;
    const base = { monitorId: row.id, expectedVersion: row.version };
    void submit(action === "start" ? { action, ...base, consent: true } : { action, ...base }, message);
  }

  const allowedFields = new Set(options?.fields.flatMap(group => group.names) ?? []);
  const fieldsReady = Boolean(options?.fields.length && fields.length && fields.every(field => allowedFields.has(field)) &&
    options.fields.every(group => group.optional || (group.requiredField ? fields.includes(group.requiredField) : group.names.some(name => fields.includes(name)))));
  const canStart = Boolean(row && editable && !dirty && fieldsReady && !options?.issue && !loadingOptions && !loadError);
  const showShareLink = options && !options.usesApiKey && options.identity;
  return <div className="grid min-w-0 gap-4">
    {row ? <Summary row={row} coverage /> : <p className="fm-meta">Save a draft, then confirm which fields Studio may collect for this {tenantWord}.</p>}
    {row?.status === "active" ? <p className="fm-meta">
      Calls today: {row.callsToday} of {row.dailyCallBudget}{row.nextRunAt ? <> · Next scheduled check {delta(row.nextRunAt)}</> : null}
    </p> : null}
    {!board.enabled ? <p className="fm-meta">Turn on Trends to start, resume or refresh monitors.</p> : null}
    {options?.legacyOverlap || row?.legacyOverlap ? <Overlap /> : null}
    {notice ? <p role="status" className="fm-meta">{notice}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {loadError ? <div role="alert"><p>{loadError}</p><FormButton size="sm" onClick={() => setRetry(retry + 1)}>Retry setup</FormButton></div> : null}
    {editable ? <form className="grid gap-3" onSubmit={save} onChange={() => { setDirty(true); setConsent(false); }}>
      <label className="fm-label"><span>Account access</span>
        <select className="fm-field max-w-full" value={scope} disabled={pending || Boolean(row?.consentVersion)}
          onChange={event => { setScope(event.target.value as TrendsScope); setConnectionId(""); setFields([]); }}>
          <option value="rival_public">Public account</option><option value="own_account">Connected account</option>
        </select>
      </label>
      {loadingOptions ? <p className="fm-meta" role="status">Checking scheduled access…</p> : null}
      {options?.issue ? <p className="fm-meta" role="status">{options.issue.message}</p> : null}
      {options?.usesApiKey ? <p className="fm-meta">Uses the app's public YouTube credential.</p> : null}
      {showShareLink ? <>
        <label className="fm-label"><span>Team connection</span>
          <select className="fm-field max-w-full" value={connectionId} disabled={pending}
            onChange={event => { setConnectionId(event.target.value); setFields([]); }}>
            <option value="">Choose a connection</option>
            {connectionId && !options.connections.some(connection => connection.id === connectionId) ? <option value={connectionId}>Saved connection unavailable</option> : null}
            {options.connections.map(connection => <option key={connection.id} value={connection.id} disabled={!connection.sharedWithLocation || connection.status !== "active"}>
              {connection.relation === "mine" ? "Your connection" : connection.ownerName ?? "Team connection"}
              {connection.accountLabel ? ` · ${connection.accountLabel}` : ""}
              {connection.status !== "active" ? " · Reconnect needed" : !connection.sharedWithLocation ? " · Share first" : ""}
            </option>)}
          </select>
        </label>
        <p className="fm-meta">Only the owner can share or stop sharing their connection in <Link className="fm-link" href={connectionPage}>Social accounts</Link>.</p>
      </> : null}
      {options?.fields.map(group => <fieldset key={group.operation} className="grid gap-2">
        <legend className="fm-label mb-1">{readLabel[group.operation] ?? "Permitted fields"}</legend>
        <div className="grid gap-2 sm:grid-cols-2">{group.names.map(name => <label key={name} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 shrink-0" checked={fields.includes(name)} disabled={pending}
            onChange={() => setFields(current => current.includes(name) ? current.filter(entry => entry !== name) : [...current, name])} />
          <span className="[overflow-wrap:anywhere]">{fieldLabel(name)}{group.requiredField === name ? " (needed to track posts)" : ""}</span>
        </label>)}</div>
      </fieldset>)}
      <p className="fm-meta">Runs through the hosted API. Publication times let Studio schedule age-based checks.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="fm-label"><span>Check every (minutes)</span><input name="cadence" className="fm-field" type="number" step={1} min={60} max={1440} required defaultValue={row?.cadenceMinutes ?? 60} /></label>
        <label className="fm-label"><span>Daily provider call limit</span><input name="budget" className="fm-field" type="number" step={1} min={options?.minimumBudget ?? 1}
          max={10000} required defaultValue={row?.dailyCallBudget ?? 100} /></label>
      </div>
      <PreferenceFields value={row ?? board.preferences} />
      <div><FormButton type="submit" size="sm" variant="secondary" disabled={loadingOptions || Boolean(loadError) || !options?.identity || Boolean(row && !dirty)} loading={pending}>Save draft</FormButton></div>
    </form> : null}
    {row && editable && (row.status === "draft" || row.status === "paused") ? <div className="grid gap-2 border-t border-form-line pt-3">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 shrink-0" checked={consent} disabled={!canStart || pending} onChange={event => setConsent(event.target.checked)} />
        <span>I authorize scheduled reads of the saved fields for {locationName} Trends, up to {row.dailyCallBudget} provider calls a day.</span>
      </label>
      {!dirty && !fieldsReady && !options?.issue && options?.fields.length ? <p className="fm-meta">Select fields for each required read, then save the draft.</p> : null}
      <div><FormButton variant="primary" size="sm" disabled={!canStart || !consent || pending}
        onClick={() => act("start", "Monitoring started. The next schedule tick can claim a check.")}>{row.consentVersion ? "Start with new consent" : "Start monitoring"}</FormButton></div>
    </div> : null}
    {row && row.status !== "revoked" ? <div className="flex flex-wrap gap-2">
      {row.status === "active" ? <>
        <FormButton size="sm" disabled={pending} onClick={() => act("pause", "Monitor paused.")}>Pause monitor</FormButton>
        <FormButton size="sm" disabled={!board.enabled || pending} onClick={() => act("refresh", "Refresh scheduled for the next eligible tick.")}>Request refresh</FormButton>
      </> : null}
      {row.status === "paused" && board.enabled ? <FormButton size="sm" disabled={!canStart || pending}
        onClick={() => act("resume", "Monitor resumed.")}>Resume with existing consent</FormButton> : null}
      <AlertDialog open={revoke} onOpenChange={setRevoke}>
        <AlertDialogTrigger asChild><FormButton size="sm" variant="ghost" disabled={pending}>
          {row.consentVersion ? "Revoke consent" : "Revoke draft"}
        </FormButton></AlertDialogTrigger>
        <AlertDialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke this monitor?</AlertDialogTitle>
            <AlertDialogDescription>Revocation cancels its scheduled checks. Retained observations expire on their original dates.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep monitor</AlertDialogCancel>
            <FormButton size="sm" variant="danger" onClick={() => { setRevoke(false); act("revoke", "Monitor revoked."); }}>
              Confirm revocation
            </FormButton>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div> : null}
  </div>;
}

type PreferenceValues = Pick<MonitorPreferences, "languages" | "markets" | "topics">;
function PreferenceFields({ value }: { value: PreferenceValues }) {
  return <div className="grid gap-3">
    <label className="fm-label"><span>Language codes (comma-separated, e.g. en, el)</span><input name="languages" className="fm-field" maxLength={130} defaultValue={value.languages.join(", ")} /></label>
    <label className="fm-label"><span>Markets (comma-separated)</span><input name="markets" className="fm-field" maxLength={1638} defaultValue={value.markets.join(", ")} /></label>
    <label className="fm-label"><span>Topics (comma-separated)</span><input name="topics" className="fm-field" maxLength={1638} defaultValue={value.topics.join(", ")} /></label>
  </div>;
}

function PreferencesControl({ locationId, tenantWord, board }: WorkspaceProps) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<{ error: boolean; message: string }>();
  const [value, setValue] = useState(board.preferences);
  const [pending, setPending] = useState(false);
  const router = useRouter();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    setPending(true);
    const result = await trendsApi<MonitorPreferences>(locationId, "monitors", { method: "POST", body: {
      action: "preferences", expectedVersion: value.version, languages: split(String(data.get("languages"))),
      markets: split(String(data.get("markets"))), topics: split(String(data.get("topics"))),
    } satisfies MonitorCommand });
    if (result.ok) {
      setValue(result.data);
      setStatus({ error: false, message: "Monitoring defaults saved." });
      setOpen(false);
      router.refresh();
    } else setStatus({ error: true, message: result.error });
    setPending(false);
  }
  const feedback: ReactNode = status ? <p className="fm-meta" role={status.error ? "alert" : "status"}>{status.message}</p> : null;
  return <div>
    {status && !status.error ? feedback : null}
    <FormDialog open={open} onOpenChange={next => { setOpen(next); setStatus(undefined); }} title={`Monitoring defaults for this ${tenantWord}`}
      description="Apply these preferences to new monitor drafts."
      trigger={<FormButton size="sm" variant="secondary">Monitoring defaults</FormButton>}>
      <form className="grid gap-3" onSubmit={save}>
        <PreferenceFields value={value} />
        {status?.error ? feedback : null}
        <div><FormButton type="submit" variant="primary" loading={pending}>Save defaults</FormButton></div>
      </form>
    </FormDialog>
  </div>;
}
