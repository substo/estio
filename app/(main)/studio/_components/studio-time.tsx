"use client";
import { useEffect, useState } from "react";
import { formatStudioTime, type StudioTimeStyle } from "@/lib/studio/format-time";

/**
 * A moment in time. With the Location's `timeZone` it renders the same on server and client.
 * Without one it shows UTC first, then switches to the viewer's own time zone once the page is in the browser.
 */
export function StudioTime({ value, timeZone, style = "short" }: { value: string | number | Date | null | undefined; timeZone?: string | null; style?: StudioTimeStyle }) {
  const fixed = Boolean(timeZone);
  const [text, setText] = useState(() => formatStudioTime(value, fixed ? timeZone : "UTC", style));
  useEffect(() => { setText(formatStudioTime(value, fixed ? timeZone : undefined, style)); }, [value, timeZone, fixed, style]);
  if (!text) return null;
  const iso = new Date(value as string).toISOString();
  return <time dateTime={iso}>{text}</time>;
}
