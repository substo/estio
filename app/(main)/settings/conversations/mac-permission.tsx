"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { changeMacPermission, readMacPermission } from "./mac-permission-actions";

export function MacPermission({
  locationId,
  initial,
}: {
  locationId: string;
  initial: Awaited<ReturnType<typeof readMacPermission>>;
}) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [consent, setConsent] = useState(false);
  if (!state) return null;
  const { approved, device, version, current } = state;
  async function save() {
    if (busy || (!approved && (!consent || !device))) return;
    setBusy(true);
    setError(false);
    try {
      const updated = await changeMacPermission(
        locationId,
        version,
        approved ? null : { deviceId: device!.id, provider: device!.provider, consent: true },
      );
      const next = await readMacPermission(locationId);
      setState(next);
      setError(!updated || !!next?.approved === approved);
      setConsent(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Customer replies on Mac · {approved ? "Allowed" : "Off"}</summary>
      <div className="mt-3 space-y-3">
        <p>
          {approved ? current : device?.name + " · " + device?.provider} · Only the linked account can request a draft.
        </p>
        <p>
          Each request shares one reviewed incoming message, writing style and instructions with the selected
          subscription. The provider may retain them. The preview expires after four minutes. Staff must copy the reply
          themselves.
        </p>
        <p>Turning this off blocks pending results. It cannot recall information the provider already received.</p>
        {!approved && (
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={consent}
              disabled={busy}
              onChange={(event) => setConsent(event.target.checked)}
            />
            Allow this Mac and subscription to process approved messages for this workspace.
          </label>
        )}
        <Button type="button" disabled={busy || (!approved && !consent)} onClick={save}>
          {busy ? "Checking…" : approved ? "Revoke access" : "Allow reviewed replies"}
        </Button>
        {error && <p role="alert">Could not confirm the change. Reload settings to check the latest decision.</p>}
      </div>
    </details>
  );
}
