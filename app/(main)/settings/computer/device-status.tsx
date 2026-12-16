type DeviceState = "Online" | "Offline" | "Awaiting pairing" | "Approval required";

const STATUS_CLASS: Record<DeviceState, string> = {
  Online: "bg-form-added-bg text-form-added-text",
  Offline: "bg-form-notice-bg text-form-notice",
  "Approval required": "bg-form-soft text-form-ink",
  "Awaiting pairing": "bg-form-soft text-form-ink",
};

export function DeviceStatus({ state }: { state: DeviceState }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_CLASS[state]}`}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
    {state}
  </span>;
}
