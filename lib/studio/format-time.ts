/** Time formatting for Studio pages. Uses the Location's time zone when it has a valid one; otherwise the viewer's own. */

export function validTimeZone(value: string | null | undefined): value is string {
  if (!value) return false;
  try { new Intl.DateTimeFormat("en-GB", { timeZone: value }); return true; } catch { return false; }
}

export type StudioTimeStyle = "short" | "long" | "date" | "time";
const options: Record<StudioTimeStyle, Intl.DateTimeFormatOptions> = {
  short: { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" },
  long: { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" },
  date: { day: "numeric", month: "short", year: "numeric" },
  time: { hour: "2-digit", minute: "2-digit", second: "2-digit" },
};

/** Format an instant. `timeZone` omitted (or invalid) uses the runtime's zone: on the server that is UTC, so show the zone name. */
export function formatStudioTime(value: string | number | Date | null | undefined, timeZone?: string | null, style: StudioTimeStyle = "short"): string {
  if (value === null || value === undefined || value === "") return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const zone = validTimeZone(timeZone) ? timeZone : undefined;
  return new Intl.DateTimeFormat("en-GB", { ...options[style], ...(zone ? { timeZone: zone } : {}) }).format(date);
}
