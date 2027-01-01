import { normalizeSmsRelayPlatform } from "@/lib/sms-relay/device-capabilities";
import { FormButtonLink } from "@/components/form/button";
import { getSmsRelayDevices } from "../connections/sms-relay/actions";
import { DeviceStatus } from "./device-status";

const RELAY_SETTINGS = "/settings/connections/sms-relay";
// The Android gateway polls approximately every 15 seconds. Allow several missed polls.
const ANDROID_HEARTBEAT_TIMEOUT = 60_000;

/** Keep the existing relay authority and pairing flow as the source of truth for mobile devices. */
export async function MobileDevices({ app, role, impersonating }: {
  app: "estio" | "substo"; role: "ADMIN" | "MEMBER"; impersonating: boolean;
}) {
  let content;
  if (role !== "ADMIN" || impersonating) {
    content = <p className="text-form-muted">A {app === "substo" ? "Brand" : "Location"} admin can manage mobile devices from their own account.</p>;
  } else {
    const devices = await getSmsRelayDevices().catch(() => null);
    content = <>
      {devices === null ? <p role="alert" className="text-form-danger">Could not load mobile devices.</p> : devices.length ? <ul className="space-y-3">{devices.map(device => {
        const isIPhone = normalizeSmsRelayPlatform(device.platform) === "ios";
        const carrier = device.capabilities?.includes("ios_carrier_sms");
        const lastSeen = device.lastSeenAt ? Date.parse(device.lastSeenAt) : NaN;
        const online = device.status.toLowerCase() === "online" && Date.now() - lastSeen <= ANDROID_HEARTBEAT_TIMEOUT;
        return <li key={device.id} className="space-y-1 rounded-2xl bg-form-soft p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-words font-medium">{device.label}</span>
            <DeviceStatus state={!device.paired ? "Awaiting pairing" : isIPhone && !carrier ? "Approval required" : online ? "Online" : "Offline"} />
          </div>
          <p className="text-form-muted">{carrier ? "iPhone carrier pilot" : isIPhone ? "iPhone" : "Android"}
            {isIPhone && device.canBindWhatsApp && ` · WhatsApp Web allowed while ${app === "substo" ? "Substo" : "Estio"} is open`}
            {device.lastSeenAt && <> · Last seen <time dateTime={device.lastSeenAt}>{new Date(device.lastSeenAt).toLocaleString("en-GB", { timeZone: "Asia/Nicosia", dateStyle: "medium", timeStyle: "short" })}</time></>}</p>
        </li>;
      })}</ul> : <p className="text-form-muted">{app === "substo" ? "No iPhones connected yet." : "No mobile devices connected yet."}</p>}
      <div><FormButtonLink href={RELAY_SETTINGS} variant="secondary">Manage mobile devices</FormButtonLink></div>
    </>;
  }

  return <section className="fm-set-card" aria-labelledby="mobile-devices-heading">
    <h2 id="mobile-devices-heading" className="fm-set-title">Mobile devices</h2>
    {content}
  </section>;
}
