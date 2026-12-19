"use client";

import { useSyncExternalStore } from "react";
import type { AutomationBucket } from "@/lib/studio/automation-policy";

export const bucketNames = {
  comments: "Manual comments",
  background: "Background and import",
  media: "Transcription and details",
} satisfies Record<AutomationBucket, string>;

function browserFormatters() {
  const timestamp = (precise: boolean) => new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
    fractionalSecondDigits: precise ? 3 : undefined, timeZoneName: "short",
  });
  const units = (unit: string) => new Intl.NumberFormat(undefined, { style: "unit", unit, unitDisplay: "short" });
  const seconds = units("second");
  const minutes = units("minute");
  const hours = units("hour");
  const whole = timestamp(false);
  const precise = timestamp(true);
  return {
    time: (at: number) => (at % 1000 ? precise : whole).format(at),
    seconds: (ms: number) => seconds.format(ms / 1000),
    countdown(ms: number) {
      const total = Math.ceil(ms / 1000);
      return [
        total >= 3600 && hours.format(Math.floor(total / 3600)),
        total >= 60 && minutes.format(Math.floor(total / 60) % 60),
        seconds.format(total % 60),
      ].filter(Boolean).join(" ");
    },
  };
}

// Do not rely on identical ICU versions during server rendering and hydration.
const utc = {
  time: (at: number) => new Date(at).toISOString().replace("T", " ").replace(/(\.000)?Z$/, " UTC"),
  seconds: (ms: number) => `${ms / 1000} s`,
  countdown: (ms: number) => `${Math.ceil(ms / 1000)} s`,
};
const local = browserFormatters();
const subscribe = () => () => {};

// Hydrate in UTC, then use the browser's locale and time zone without a mismatch.
export function useDashboardTime() {
  return useSyncExternalStore(subscribe, () => local, () => utc);
}

export function AutomationTime({ at }: { at: number }) {
  const { time } = useDashboardTime();
  return <time dateTime={new Date(at).toISOString()}>{time(at)}</time>;
}
