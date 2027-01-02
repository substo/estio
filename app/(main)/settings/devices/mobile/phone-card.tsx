"use client";

import { useEffect, useState, useTransition } from "react";
import { Copy } from "lucide-react";
import { FormButton } from "@/components/form/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { normalizeSmsRelayPlatform } from "@/lib/sms-relay/device-capabilities";
import { DeviceStatus } from "../device-status";
import { getDeviceActivityStats, updateDevice, type DeviceActivityStats, type SmsRelayDevice } from "./actions";
import { formatLastSeen, phoneOnline } from "./device-header-status";

export function PhoneCard({ device, substo, smsEnabled, tick, automatic, tunnel, onUnlink, onUpdated }: {
  device: SmsRelayDevice;
  substo: boolean;
  smsEnabled: boolean;
  tick: number;
  automatic?: boolean;
  tunnel: "online" | "offline" | "unbound" | null;
  onUnlink: (id: string) => void;
  onUpdated: () => void;
}) {
  const iphone = normalizeSmsRelayPlatform(device.platform) === "ios";
  const carrier = device.capabilities.includes("ios_carrier_sms");
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(device.label);
  const [phone, setPhone] = useState(device.phoneNumber || "");
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState("");
  const [stats, setStats] = useState<DeviceActivityStats | null>(null);
  const online = phoneOnline(device);
  const service = online ? iphone ? "Recent iPhone check-in" : "Foreground service active"
    : device.status === "online" && device.lastSeenAt
      ? Date.now() - Date.parse(device.lastSeenAt) >= 600_000 ? "Unreachable" : "Service idle"
      : "Offline";

  useEffect(() => {
    if (!device.paired) return;
    let active = true;
    getDeviceActivityStats(device.id).then(result => {
      if (active) setStats(result);
    }).catch(() => { if (active) setStats(null); });
    return () => { active = false; };
  }, [device.id, device.paired, tick]);

  function save() {
    setFeedback("");
    startTransition(async () => {
      try {
        await updateDevice(device.id, carrier ? { label } : { label, phoneNumber: phone });
        setEditing(false);
        onUpdated();
      } catch {
        setFeedback("Could not save this phone. Check the name and number and try again.");
      }
    });
  }

  async function copyNumber() {
    if (!device.phoneNumber) return;
    try {
      await navigator.clipboard.writeText(device.phoneNumber);
      setFeedback("Number copied.");
    } catch {
      setFeedback("Could not copy the number. Select it to copy it manually.");
    }
  }

  return <article className="grid min-w-0 gap-3 rounded-xl border border-form-line bg-form-surface p-4 [overflow-wrap:anywhere]">
    {editing ? <form className="grid min-w-0 gap-3" onSubmit={event => {
      event.preventDefault();
      if (label.trim() && !isPending) save();
    }}>
      <label>Device label
        <input className="fm-field" required autoFocus value={label} disabled={isPending} onChange={event => setLabel(event.target.value)} />
      </label>
      <label>{carrier ? "Dedicated pilot line" : "Mobile phone number"}
        <input className="fm-field" type="tel" readOnly={carrier} disabled={isPending} value={phone}
          placeholder="e.g. +35799123456" onChange={event => setPhone(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <FormButton size="sm" disabled={isPending} onClick={() => { setEditing(false); setFeedback(""); }}>Cancel</FormButton>
        <FormButton size="sm" variant="primary" type="submit" disabled={!label.trim()} loading={isPending}>Save</FormButton>
      </div>
    </form> : <div className="fm-set-head-row">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="fm-h4 min-w-0">{device.label}</h3>
          <DeviceStatus state={!device.paired ? "Awaiting pairing" : online ? "Online" : "Offline"} />
        </div>
        <div className="fm-meta flex flex-wrap items-center gap-2">
          <span>{carrier ? "iPhone carrier pilot" : iphone ? "iPhone" : "Android"}</span>
          {device.phoneNumber
            ? <button className="inline-flex items-center gap-1" title="Copy phone number" onClick={copyNumber}>
                {device.phoneNumber}<Copy size={13} aria-hidden="true" />
              </button>
            : <span>No number set</span>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <FormButton size="sm" onClick={() => {
          setLabel(device.label);
          setPhone(device.phoneNumber || "");
          setFeedback("");
          setEditing(true);
        }}>Edit</FormButton>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <FormButton size="sm" variant="ghost" className="text-form-danger">Unlink</FormButton>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="[overflow-wrap:anywhere]">Unlink {device.label}?</AlertDialogTitle>
              <AlertDialogDescription>
                This cancels pending SMS jobs and disconnects any linked WhatsApp Web session.
                Pair the phone again to resume service.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => onUnlink(device.id)} className="bg-form-danger">Unlink phone</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>}
    {feedback && <p role="status" className="fm-meta">{feedback}</p>}
    {device.paired && <>
      <dl className="grid min-w-0 gap-2 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">SMS{!smsEnabled && " · Off"}</dt>
          <dd>{carrier ? "Automatic for the approved number only" : iphone ? "Approval required for each SMS" : "Automatic relay"}</dd>
        </div>
        <div><dt className="font-medium">Network tunnel</dt>
          <dd>{tunnel ? tunnel === "online" ? "STO connected" : "STO offline"
            : device.canBindWhatsApp ? "Available for WhatsApp Web" : "Unavailable for this pairing"}</dd>
          {iphone && !automatic && device.canBindWhatsApp && <dd className="fm-meta">Keep {substo ? "Substo" : "Estio"} open on the iPhone.</dd>}
        </div>
      </dl>
      <p className="fm-meta">{service} · Last seen <time dateTime={device.lastSeenAt ?? undefined}>
        {formatLastSeen(device.lastSeenAt)}</time> · Paired {new Date(device.createdAt).toLocaleDateString("en-GB", { dateStyle: "medium" })}</p>
      {stats && (stats.sentToday || stats.failedToday || stats.queuedNow || stats.lastMessageAt) ? <p className="fm-meta">
        {stats.sentToday} sent today · {stats.failedToday} failed today · {stats.queuedNow} queued
        {stats.lastMessageAt && <> · Last SMS {formatLastSeen(stats.lastMessageAt)}</>}
      </p> : null}
    </>}
  </article>;
}
