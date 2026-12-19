import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Use the physical working directory of this web process, never the moving live symlink.
// Only the deployment script writes this marker, after publication or a traffic rollback.
export async function retiringSlot() {
  const marker = await readFile(join(process.cwd(), ".next", "estio-draining"), "utf8");
  return /^(?:[a-f0-9]{40}|rollback)$/.test(marker.trim());
}

// Share one bounded poll across subscribers. A missing or unreadable marker is
// never permission to close a stream. No timer runs without listeners.
export function createDrainWatcher(check = retiringSlot, intervalMs = 5_000) {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let checking = false;
  async function poll() {
    if (checking) return;
    checking = true;
    try {
      if (!(await check())) return;
      for (const listener of [...listeners]) listener();
    } catch {
      // The active slot normally has no marker.
    } finally {
      checking = false;
    }
  }
  return (listener: () => void) => {
    listeners.add(listener);
    if (!timer) {
      timer = setInterval(poll, intervalMs);
      timer.unref();
    }
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        clearInterval(timer);
        timer = undefined;
      }
    };
  };
}

const onDrain = createDrainWatcher();

// Finish the HTTP response normally. EventSource reconnects on the same origin
// with its own Last-Event-ID. Do not send 204 or close the client EventSource.
export function watchStreamDrain(
  controller: ReadableStreamDefaultController<Uint8Array>,
  close: () => void,
  options: { watch?: typeof onDrain; needsCursor?: () => boolean } = {},
) {
  const stop = (options.watch ?? onDrain)(() => {
    stop();
    try {
      const retry = 1_000 + Math.floor(Math.random() * 2_000);
      // A viewing session may not have sent its first event yet.
      const cursor = options.needsCursor?.() ? `id: handoff-${Date.now()}\n` : "";
      controller.enqueue(new TextEncoder().encode(`${cursor}retry: ${retry}\nevent: app-handoff\ndata: {}\n\n`));
    } catch {
      // The browser may already have disconnected.
    } finally {
      close();
    }
  });
  return stop;
}
