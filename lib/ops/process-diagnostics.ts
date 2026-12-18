import { getHeapStatistics } from "node:v8";
import { monitorEventLoopDelay } from "node:perf_hooks";

const FLAG = Symbol.for("estio.processDiagnostics");

/** Logs crashes, unhandled rejections, and a once-a-minute event-loop lag and memory line, so intermittent 502s leave a trace in the app log. */
export function installProcessDiagnostics(intervalMs = 60_000) {
  const scope = globalThis as unknown as Record<symbol, boolean>;
  if (scope[FLAG]) return;
  scope[FLAG] = true;
  // The monitor variant observes without changing Node's default crash behaviour.
  process.on("uncaughtExceptionMonitor", (_error, origin) => console.error("[process] uncaughtException", origin));
  process.on("unhandledRejection", () => console.error("[process] unhandledRejection"));
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();
  const timer = setInterval(() => {
    const { rss, heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage();
    const mb = (bytes: number) => Math.round(bytes / 1048576);
    const maxMs = Math.round(lag.max / 1e6), p99Ms = Math.round(lag.percentile(99) / 1e6);
    console[maxMs >= 1000 ? "warn" : "log"](`[process] pid=${process.pid} uptimeS=${Math.round(process.uptime())} rssMb=${mb(rss)} heapMb=${mb(heapUsed)}/${mb(heapTotal)} loopLagP99Ms=${p99Ms} loopLagMaxMs=${maxMs} limitMb=${mb(getHeapStatistics().heap_size_limit)} externalMb=${mb(external)} buffersMb=${mb(arrayBuffers)} handles=${process.getActiveResourcesInfo().length}`);
    lag.reset();
  }, intervalMs);
  timer.unref();
}
