import {
  automationDashboardPath, automationPollMs, type AutomationDashboard, type AutomationDashboardMac,
} from "@/lib/studio/automation-dashboard";
import { automationBuckets, automationConfigSchema, type AutomationConfig } from "@/lib/studio/automation-policy";
import { DEVICE_ONLINE_SECONDS } from "@/lib/studio/devices-policy";

export function checkInExpires(mac: AutomationDashboardMac) {
  return mac.seenAt == null ? 0 : mac.seenAt + DEVICE_ONLINE_SECONDS * 1000;
}

export type DashboardState = {
  snapshot: AutomationDashboard;
  formConfig: AutomationConfig;
  awaitingSave: boolean;
  status: "live" | "stale" | "offline";
  now: number;
  refreshing: boolean;
} | null;

function nextDeadline({ queue, macs, asOf }: AutomationDashboard) {
  let next = Infinity;
  function consider(at?: number | null) {
    if (at && at > asOf) next = Math.min(next, at);
  }
  for (const job of queue.jobs) consider(job.retryAt);
  for (const mac of macs) {
    if (mac.online) consider(checkInExpires(mac));
    consider(mac.delay?.current?.eligibleAt);
    consider(mac.platformRetryAt);
    for (const bucket of automationBuckets) {
      const hold = mac.holds[bucket];
      if (hold && "retryAt" in hold) consider(hold.retryAt);
    }
  }
  return next;
}

/** One store per rendered Location. No shared cache, even across tabs. */
export function createDashboardPoll(locationId: string, initial: AutomationDashboard) {
  let state: DashboardState = {
    snapshot: initial, formConfig: initial.config, awaitingSave: false,
    now: initial.asOf, status: "live", refreshing: false,
  };
  let notify: (() => void) | undefined;
  let request: AbortController | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let tick: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  function update(patch: Partial<NonNullable<DashboardState>>) {
    if (!state) return;
    state = { ...state, ...patch };
    notify?.();
  }

  function cancel() {
    clearTimeout(pollTimer);
    clearTimeout(timeout);
    clearTimeout(tick);
    request?.abort();
    request = undefined;
  }

  function failed() {
    cancel();
    update({ status: navigator.onLine ? "stale" : "offline", refreshing: false });
    if (navigator.onLine) {
      const retry = Math.min(60_000, automationPollMs * 2 ** failures);
      failures++;
      pollTimer = setTimeout(refresh, retry);
    }
  }

  // Tick for timed holds and expiring check-ins. The poll timer owns expiry, even
  // when the tab throttles second ticks. Never advance an old snapshot on error.
  function schedule(snapshot: AutomationDashboard) {
    const received = performance.now();
    const deadline = nextDeadline(snapshot);
    const delay = deadline - snapshot.asOf;
    pollTimer = setTimeout(refresh, Math.min(automationPollMs, delay));
    if (!Number.isFinite(delay)) return;
    function advance() {
      const now = snapshot.asOf + Math.floor(performance.now() - received);
      update({ now });
      // A slow read at one deadline must not freeze another Mac's clock.
      tick = setTimeout(advance, now < deadline ? Math.min(1000, deadline - now) : 1000);
    }
    tick = setTimeout(advance, Math.min(1000, delay));
  }

  async function refresh() {
    if (!notify || !state || request || document.hidden || !navigator.onLine) return;
    clearTimeout(pollTimer);
    const controller = new AbortController();
    request = controller;
    timeout = setTimeout(failed, automationPollMs);
    if (state.status !== "live") update({ refreshing: true });
    try {
      const response = await fetch(automationDashboardPath, {
        credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: { "X-Studio-Tenant": locationId },
      });
      if (controller.signal.aborted) return;
      if ([400, 401, 403, 409].includes(response.status)) {
        cancel();
        state = null;
        notify?.();
        return;
      }
      if (!response.ok) throw new Error();
      const snapshot: AutomationDashboard = await response.json();
      if (controller.signal.aborted || !state) return;
      const { queue, config, asOf } = snapshot;
      if (!Number.isSafeInteger(asOf) || asOf < state.snapshot.asOf ||
        !automationConfigSchema.safeParse(config).success || config.version < state.snapshot.config.version ||
        !Array.isArray(snapshot.macs) || !Array.isArray(queue.jobs) ||
        ![queue.running, queue.queued, queue.expired].every(count => Number.isSafeInteger(count) && count >= 0)) throw new Error();
      clearTimeout(timeout);
      clearTimeout(tick);
      request = undefined;
      failures = 0;
      schedule(snapshot);
      const saved = state.awaitingSave && config.version > state.formConfig.version;
      update({
        snapshot, status: "live", now: asOf, refreshing: false,
        ...(saved && { formConfig: config, awaitingSave: false }),
      });
    } catch {
      if (!controller.signal.aborted) failed();
    }
  }

  function resume() {
    if (!state) return;
    if (document.hidden || !navigator.onLine) {
      cancel();
      update({ status: navigator.onLine ? "stale" : "offline", refreshing: false });
    } else {
      void refresh();
    }
  }

  function subscribe(listener: () => void) {
    notify = listener;
    if (state?.status === "live") schedule(state.snapshot);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    window.addEventListener("offline", resume);
    resume();
    return () => {
      notify = undefined;
      cancel();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", resume);
    };
  }

  function onSaved() {
    if (!state || !notify) return;
    // The current request could predate the write. Keep the form locked until
    // we read back the normalized document, including any legacy shared cap.
    cancel();
    update({ awaitingSave: true });
    resume();
  }

  return { locationId, subscribe, read: (): DashboardState => state, refresh, onSaved };
}
