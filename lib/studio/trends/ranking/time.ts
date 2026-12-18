/** Preserve the PostgreSQL microseconds that Date.parse drops. */
export function rankingTimestamp(iso: string | null | undefined): bigint | null {
  if (iso == null) return null;
  const parts = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(iso);
  if (!parts) return null;
  const milliseconds = Date.parse(iso);
  if (!Number.isFinite(milliseconds)) return null;
  const fraction = parts[1] ?? "";
  return BigInt(milliseconds) * BigInt(1000) + BigInt(fraction.padEnd(6, "0").slice(3, 6));
}

export function rankingTimestampText(at: bigint): string {
  const subMillisecond = ((at % BigInt(1000)) + BigInt(1000)) % BigInt(1000);
  const iso = new Date(Number((at - subMillisecond) / BigInt(1000))).toISOString();
  return subMillisecond === BigInt(0) ? iso : iso.replace("Z", String(subMillisecond).padStart(3, "0") + "Z");
}
