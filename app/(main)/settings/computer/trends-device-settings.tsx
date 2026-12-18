"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { trendsApi } from "@/app/(main)/studio/_components/trends-api";
import { platformLabel } from "@/app/(main)/studio/_components/trends-presentation";
import { FormButton } from "@/components/form/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { TRENDS_PLATFORMS, type TrendsPlatform } from "@/lib/studio/trends/contract";
import {
  GRANT_DAYS, OPERATION_LIMITS, isRemoteOperation, type DeviceCommand, type DeviceOperation, type DeviceSummary, type GrantView,
} from "@/lib/studio/trends/devices/policy";
import { TrendsInteractiveBrowser } from "./trends-interactive-browser";

type Mac = { id: string; name: string; online: boolean; shareSupported: boolean };
type Scope = "mine" | "location";
type SettingsCommand = Extract<DeviceCommand, { action: "create" | "stop_lease" | "revoke" }>;
type Execute = (command: SettingsCommand, success: string) => Promise<boolean>;

const OPERATION_LABEL: Record<DeviceOperation, string> = {
  local_browser_share: "Send to Trends from Mac",
  local_browser_read: "Local browser read",
  device_relay: "Remote device route",
  cloud_browser: "Cloud document visit",
};

const bytes = (value: number) => value >= 1_048_576 ? `${+(value / 1_048_576).toFixed(1)} MiB`
  : value >= 1024 ? `${+(value / 1024).toFixed(1)} KiB` : `${value} B`;

export function TrendsDeviceSettings({ locationId, tenantWord, macs, initiallyOpen }: {
  locationId: string; tenantWord: string; macs: Mac[]; initiallyOpen: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return <details id="trends-devices" className="fm-set-card scroll-mt-4" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="fm-h4 cursor-pointer">Trends devices</summary>
    {open ? <DevicePermissions locationId={locationId} tenantWord={tenantWord} macs={macs} /> : null}
  </details>;
}

function DevicePermissions({ locationId, tenantWord, macs }: { locationId: string; tenantWord: string; macs: Mac[] }) {
  const [summary, setSummary] = useState<DeviceSummary | null>(null);
  const [scope, setScope] = useState<Scope>("mine");
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [notice, setNotice] = useState("");
  const status = useRef<HTMLParagraphElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setReadError("");
    const result = await trendsApi<DeviceSummary>(locationId, `devices?scope=${scope}`);
    if (result.ok && Array.isArray(result.data?.grants)) {
      setSummary(result.data);
      setCanManage(result.data.canManage);
    } else {
      setSummary(null);
      setReadError(result.ok ? "Trends device status is unavailable." : result.error.replace(/\bLocation\b/g, tenantWord));
    }
    setLoading(false);
  }, [locationId, scope, tenantWord]);

  useEffect(() => { void load(); }, [load]);

  async function execute(command: SettingsCommand, success: string) {
    setSaving(true);
    setWriteError("");
    setNotice("");
    const result = await trendsApi(locationId, "devices", { method: "POST", body: command });
    setSaving(false);
    if (result.ok) setNotice(success);
    else setWriteError(result.error.replace(/\bLocation\b/g, tenantWord));
    const refresh = result.ok || [403, 404, 409].includes(result.status);
    if (refresh) void load();
    return refresh;
  }

  const busy = loading || saving;
  const grants = summary?.grants.filter(grant => grant.status === "active" || grant.leases.length > 0) ?? [];
  const eligible = macs.filter(mac => mac.shareSupported && !grants.some(grant =>
    grant.mine && grant.deviceId === mac.id && grant.operation === "local_browser_share" && grant.status === "active"));
  const shareAvailable = summary?.available && summary.switches.operations.local_browser_share;
  return <div className="grid gap-3 pt-3">
    <div className="flex flex-wrap items-end gap-3">
      {canManage ? <label className="grid gap-1">
        Permission scope
        <select className="fm-field" value={scope} disabled={busy} onChange={event => {
          setSummary(null);
          setScope(event.target.value as Scope);
          setWriteError("");
          setNotice("");
          setLoading(true);
        }}>
          <option value="mine">My permissions</option>
          <option value="location">This {tenantWord}</option>
        </select>
      </label> : null}
      <FormButton size="sm" aria-disabled={busy} onClick={() => { if (!busy) void load(); }}>Refresh device status</FormButton>
    </div>
    <p ref={status} role="status" tabIndex={-1} className="fm-meta" hidden={!busy && !notice && !writeError}>
      {saving ? "Updating Trends permissions…" : loading ? "Checking Trends permissions…" : notice || "Review Trends permissions."}
    </p>
    {readError ? <p role="alert" className="text-sm text-form-danger">{readError}</p> : null}
    {writeError ? <p role="alert" className="text-sm text-form-danger">{writeError}</p> : null}
    {summary ? <>
      {!summary.available ? <p className="fm-body">Trends device access is off for this {tenantWord}.</p> : null}
      {!grants.length ? <p className="fm-meta">No active Trends device permissions{scope === "mine" ? " for your account" : ""}.</p> : null}
      {grants.map(grant => {
        const route = summary.routes.find(selected => selected.grantId === grant.id);
        const mac = grant.mine && grant.deviceKind === "mac_companion" ? macs.find(item => item.id === grant.deviceId) : undefined;
        const interactivePlatform = scope === "mine" && grant.mine && grant.connectionId && grant.operation === "cloud_browser" &&
          grant.status === "active" && grant.device.online ? grant.platforms.find(platform => summary.interactivePlatforms?.includes(platform)) : undefined;
        return <Permission key={grant.id} grant={grant} selected={Boolean(route)} busy={busy} canManage={summary.canManage}
          available={summary.available && summary.switches.operations[grant.operation]} oldMac={mac?.shareSupported === false}
          interactive={interactivePlatform ? <TrendsInteractiveBrowser grant={grant} platform={interactivePlatform} locationId={locationId} tenantWord={tenantWord} /> : null}
          offlineReason={route?.status === "offline" ? route.reason : null} execute={execute} returnFocus={() => status.current?.focus()} />;
      })}
      {!summary.interactivePlatforms?.length && (summary.available || grants.some(grant => isRemoteOperation(grant.operation))) ? (
        <p className="fm-meta">Remote routing and cloud document visits are disabled. The capability policy blocks cloud visits.</p>
      ) : null}
      {shareAvailable && scope === "mine" ? <>
        {eligible.length ? <ConnectMac key={eligible.map(mac => mac.id).join(",")} macs={eligible} busy={busy} execute={execute} /> : null}
        {!macs.length ? <p className="fm-body">Pair your own Mac to allow Send to Trends. <Link className="fm-link" href="#pair-heading">Connect a Mac</Link></p> : null}
        {macs.some(mac => !mac.shareSupported) ? <p className="fm-meta">Update the companion on your Mac to add Send to Trends support.</p> : null}
        {grants.some(grant => grant.mine && grant.status === "active" && grant.operation === "local_browser_share") ? (
          <details className="grid gap-2">
            <summary className="fm-link cursor-pointer">Send a link from your Mac</summary>
            <p className="fm-body">Open the dedicated Trends browser on your Mac. Select a post or profile, then send its link to Trends.</p>
            <pre className="whitespace-pre-wrap break-all rounded bg-form-soft p-2 text-xs">npm run start:studio-companion -- trends-browser{"\n"}npm run start:studio-companion -- trends-send</pre>
          </details>
        ) : null}
      </> : null}
    </> : null}
  </div>;
}

function ConnectMac({ macs, execute, busy }: { macs: Mac[]; execute: Execute; busy: boolean }) {
  const [mac, setMac] = useState("");
  const [platforms, setPlatforms] = useState<TrendsPlatform[]>([]);
  return <form className="grid gap-2" onSubmit={event => {
    event.preventDefault();
    if (mac && platforms.length && !busy) {
      void execute({ action: "create", operation: "local_browser_share", deviceKind: "mac_companion", deviceId: mac, platforms }, "Send to Trends permission saved.");
    }
  }}>
    <h3 className="fm-h3">Allow Send to Trends</h3>
    <label className="grid gap-1">Paired Mac
      <select className="fm-field" value={mac} onChange={event => setMac(event.target.value)} disabled={busy}>
        <option value="">Choose your Mac</option>
        {macs.map(item => <option key={item.id} value={item.id}>{item.name} · {item.online ? "Online" : "Offline"}</option>)}
      </select>
    </label>
    <fieldset className="flex flex-wrap gap-x-4 gap-y-2" disabled={busy}>
      <legend className="fm-h4 mb-1">Platforms</legend>
      {TRENDS_PLATFORMS.map(platform => <label key={platform} className="fm-check">
        <input type="checkbox" checked={platforms.includes(platform)} onChange={event => {
          const checked = event.target.checked;
          setPlatforms(current => checked ? [...current, platform] : current.filter(value => value !== platform));
        }} />
        {platformLabel(platform)}
      </label>)}
    </fieldset>
    <p className="fm-meta">Permission lasts {GRANT_DAYS.default} days and allows {OPERATION_LIMITS.local_browser_share.requests} sends per 10 minutes.</p>
    <div><FormButton type="submit" variant="primary" disabled={busy || !mac || !platforms.length}>Allow link sharing</FormButton></div>
  </form>;
}

function Permission({ grant, selected, busy, canManage, available, oldMac, offlineReason, execute, returnFocus, interactive }: {
  grant: GrantView; selected: boolean; busy: boolean; canManage: boolean; available: boolean; oldMac: boolean; offlineReason: string | null;
  execute: Execute; returnFocus: () => void;
  interactive: React.ReactNode;
}) {
  const label = grant.device.label ?? (grant.deviceKind === "android_relay" ? "Android phone" : "Mac");
  const share = grant.operation === "local_browser_share";
  const canChange = grant.mine || canManage;
  const readiness = interactive ? "Ready for an owner session" : isRemoteOperation(grant.operation) ? "Remote work unavailable"
    : !share ? "Browser reads unavailable"
    : !available ? "Sharing off" : oldMac ? "Companion update required" : grant.device.online ? "Ready to send links" : offlineReason || "Sharing waits for the Mac";
  return <article className="grid min-w-0 gap-2 rounded-lg border p-3">
    <h3 className="fm-h4 break-words">{interactive ? "Cloud browser" : OPERATION_LABEL[grant.operation]} · {label}</h3>
    <p className="fm-meta">{selected ? "Selected route · " : ""}{grant.mine ? "Your permission" : "Another account’s permission"} · {grant.device.online ? "Online" : "Offline"}</p>
    <p className="fm-body">{grant.status === "active" ? readiness : grant.status === "expired" ? "Permission expired" : "Permission revoked"}</p>
    <p className="fm-meta">{grant.platforms.map(platformLabel).join(", ")} · Expires <time dateTime={grant.expiresAt}>{new Date(grant.expiresAt).toLocaleString("en-GB")}</time></p>
    <p className="fm-meta">{share ? `Limit of ${grant.limits.requests} sends per 10 minutes`
      : `Per session: ${bytes(grant.limits.bytes)}, ${grant.limits.seconds} seconds and ${grant.limits.requests} requests`}</p>
    {interactive ? <div>{interactive}</div> : null}
    {grant.leases.length ? <ul className="grid gap-2" aria-label="Active Trends sessions">
      {grant.leases.map(lease => <li key={lease.id} className="grid gap-1">
        <p className="fm-meta">{platformLabel(lease.platform)} · {bytes(lease.usage.bytes)} of {bytes(lease.limits.bytes)} · {lease.usage.seconds} of {lease.limits.seconds} seconds · {lease.usage.requests} of {lease.limits.requests} requests</p>
        {canChange ? <PermissionAction label="Stop session" description={`Stop this ${platformLabel(lease.platform)} Trends session on ${label}?`} busy={busy}
          execute={() => execute({ action: "stop_lease", leaseId: lease.id }, "Trends session stopped.")} returnFocus={returnFocus} /> : null}
      </li>)}
    </ul> : null}
    {canChange && grant.status === "active" ? <PermissionAction label={share ? "Disconnect Send to Trends" : "Revoke permission"} busy={busy}
      description={share ? `Remove permission to send links from ${label} to Trends?` : `Remove this Trends permission on ${label} and stop its active sessions?`}
      execute={() => execute({ action: "revoke", grantId: grant.id, expectedVersion: grant.version }, "Trends permission removed.")} returnFocus={returnFocus} /> : null}
  </article>;
}

function PermissionAction({ label, description, busy, execute, returnFocus }: {
  label: string; description: string; busy: boolean; execute: () => Promise<boolean>; returnFocus: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const handled = useRef(false);
  return <div>
    <AlertDialog open={open} onOpenChange={next => { if (!working) { setOpen(next); setError(""); handled.current = false; } }}>
      <AlertDialogTrigger asChild><FormButton size="sm" disabled={busy}>{label}</FormButton></AlertDialogTrigger>
      <AlertDialogContent className="max-h-[90dvh] w-[calc(100%_-_2rem)] overflow-y-auto" onCloseAutoFocus={event => {
        if (handled.current) {
          event.preventDefault();
          returnFocus();
        }
      }}>
        <AlertDialogHeader>
          <AlertDialogTitle>{label}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? <p role="alert" className="text-sm text-form-danger">{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={working}>Cancel</AlertDialogCancel>
          <FormButton variant="danger" loading={working} onClick={async () => {
            setWorking(true);
            setError("");
            handled.current = await execute();
            setWorking(false);
            if (handled.current) setOpen(false);
            else setError("Studio could not confirm the change. Try again or close this dialog to refresh device status.");
          }}>{label}</FormButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
