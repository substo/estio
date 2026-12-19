"use client";

import { useState, useSyncExternalStore } from "react";
import type { AutomationDashboard } from "@/lib/studio/automation-dashboard";
import { createDashboardPoll } from "./dashboard-poll";

export function useAutomationDashboard(locationId: string, initial: AutomationDashboard) {
  const [poll, setPoll] = useState(() => createDashboardPoll(locationId, initial));
  // A same-tenant RSC revalidation must never replace the form's edit baseline.
  // Reset during render on a switch so the old Location cannot flash on screen.
  if (poll.locationId !== locationId) setPoll(createDashboardPoll(locationId, initial));
  const state = useSyncExternalStore(poll.subscribe, poll.read, poll.read);
  return state && {
    ...state, refresh: poll.refresh, onSaved: poll.onSaved,
    stale: state.status !== "live",
    settingsChanged: !state.awaitingSave && state.snapshot.config.version !== state.formConfig.version,
  };
}

export type LiveAutomation = NonNullable<ReturnType<typeof useAutomationDashboard>>;
