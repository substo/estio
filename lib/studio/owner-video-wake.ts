// Browser imports and device claims share this signal inside the web process.
// The claim still runs through the database lease and authority checks.
type App = "estio" | "substo";
const processState = globalThis as typeof globalThis & { studioOwnerVideoWake?: Record<App, AbortController> };
const wakes = processState.studioOwnerVideoWake ??= { estio: new AbortController(), substo: new AbortController() };

export const ownerVideoWakeSignal = (app: App) => wakes[app].signal;

export function wakeOwnerVideoClaim(app: App) {
  const prior = wakes[app];
  wakes[app] = new AbortController();
  prior.abort();
}

export async function waitForOwnerVideo(wake: AbortSignal, request: AbortSignal, timeoutMs = 6000) {
  const stop = AbortSignal.any([wake, request, AbortSignal.timeout(timeoutMs)]);
  if (!stop.aborted) {
    await new Promise<void>(resolve => stop.addEventListener("abort", () => resolve(), { once: true }));
  }
  return wake.aborted && !request.aborted;
}
