"use client";

import { useEffect, useRef, useState } from "react";
import type { KnowledgeErasureStatus, KnowledgeErasureStore } from "@/lib/studio/knowledge-erasure-db";
import { useAdaptiveRefresh } from "./auto-refresh";
import { readStudioErasureStatus } from "./knowledge-erasure-actions";
import { erasureNames } from "@/lib/studio/knowledge-erasure-control-policy";

const stores: Record<KnowledgeErasureStore, string> = {
  object: "Object storage",
  device: "Paired devices and unverified local copies",
  browser: "Other browser sessions and unverified browser copies",
  restore: "Recovery journal",
  backup_expiry: "Backup expiry",
  database_retention: "Physical PostgreSQL copies, including WAL, replicas and snapshots",
};
const reasons: Record<string, string> = {
  shared_or_registered_reference: "A surviving reference uses this object.",
  shared_or_concurrent_reference: "A surviving or concurrent reference uses this object.",
  retired_watch_provenance_missing: "Some older source links have no recorded watch ID.",
  unattributed_object_inventory_unverified: "Some objects have no verified source.",
  job_object_provenance_unverified: "Some job objects have no verified source.",
  configured_bucket_address_not_found: "The configured bucket did not verify this address.",
  device_inventory_unverified: "Older, disconnected or untracked local copies still need verification.",
  browser_inventory_unverified: "Other browser sessions may still hold copies.",
  location_namespace_unverified: "The Location's storage namespace could not be verified.",
  object_namespace_unverified: "The object path could not be verified.",
};

export function ErasureReceipt({ status }: { status: KnowledgeErasureStatus }) {
  const pending = Object.keys(stores).filter(store => status.pending[store as KnowledgeErasureStore])
    .map(store => store as KnowledgeErasureStore);
  return <article className="space-y-2 rounded-lg border p-3 text-sm">
    <h3 className="font-medium">{erasureNames[status.kind]} · Database erasure applied</h3>
    <p><time dateTime={status.databaseAppliedAt}>{new Intl.DateTimeFormat("en", {
      dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
    }).format(new Date(status.databaseAppliedAt))} UTC</time></p>
    <p>Original <span className="break-all font-mono text-xs">{status.originalId}</span></p>
    <p>Request <span className="break-all font-mono text-xs">{status.requestId}</span></p>
    {Boolean(status.verifiedDeviceCaches) && <p>Scoped video cache checks reported by paired devices: {status.verifiedDeviceCaches}</p>}
    {pending.length > 0 ? <>
      <p className="font-medium">Pending verification</p>
      <ul className="list-disc space-y-1 pl-5">{pending.map(store => <li key={store}>
        {stores[store]} ({status.pending[store]})
        {Object.keys(status.pendingReasons?.[store] ?? {}).filter(reason => reasons[reason]).map(reason =>
          <span key={reason} className="block text-muted-foreground">{reasons[reason]}</span>)}
      </li>)}</ul>
    </> : <p>All recorded store receipts are verified.</p>}
  </article>;
}

export function TrackedErasureReceipt({ locationId, initial }: { locationId: string; initial: KnowledgeErasureStatus }) {
  const [status, setStatus] = useState(initial);
  const [unavailable, setUnavailable] = useState(false);
  const [watching, setWatching] = useState(true);
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const active = ["object", "device", "restore"].some(store => status.pending[store as KnowledgeErasureStore]);
  async function refresh() {
    const next = await readStudioErasureStatus(locationId, initial.requestId).catch(() => null);
    setUnavailable(!next);
    if (next) setStatus(next);
  }
  useAdaptiveRefresh(watching && (active || unavailable), refresh, 5_000, 60_000);
  useEffect(() => {
    const stop = window.setTimeout(() => setWatching(false), 120_000);
    return () => window.clearTimeout(stop);
  }, []);

  return <div ref={heading} tabIndex={-1} aria-live="polite">
    {unavailable ? <p role="status">Studio could not verify the current receipt.</p> : <ErasureReceipt status={status} />}
    <button className="mt-1 text-sm underline" type="button" onClick={() => void refresh()}>Refresh status</button>
  </div>;
}
