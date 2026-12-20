import { getHeapStatistics } from "node:v8";
import { monitorEventLoopDelay, PerformanceObserver } from "node:perf_hooks";
import { channel } from "node:diagnostics_channel";
import type { Worker } from "bullmq";
import { observeAssociation } from "../auth/association-ingress";
import { createForwardingGuard } from "./action-forwarding";
import type { IncomingMessage, ServerResponse } from "node:http";

const FLAG = Symbol.for("estio.processDiagnostics");
const mb = (bytes: number) => Math.round(bytes / 1048576);
const workloads = new Map<string, { started: number; active: number; peak: number }>();

// Heap values describe the entire process while a workload was active. Never
// retain jobs, request bodies, URLs, customer identifiers or exception text.
function start(name: string) {
  const counts = workloads.get(name) ?? { started: 0, active: 0, peak: 0 };
  workloads.set(name, counts);
  counts.started++;
  counts.active++;
  return () => {
    counts.active--;
    counts.peak = Math.max(counts.peak, mb(getHeapStatistics().used_heap_size));
  };
}

export function trackQueue(name: string, worker: Worker) {
  const active = new WeakMap<object, () => void>();
  const finish = (job?: object) => {
    if (job) {
      active.get(job)?.();
      active.delete(job);
    }
  };
  worker.on("active", job => active.set(job, start(name)));
  worker.on("completed", finish);
  worker.on("failed", finish);
}

export function installProcessDiagnostics(intervalMs = 60_000) {
  const scope = globalThis as unknown as Record<symbol, boolean>;
  if (scope[FLAG]) return;
  scope[FLAG] = true;
  process.on("uncaughtExceptionMonitor", (_error, origin) => console.error("[process] uncaughtException", origin));
  process.on("unhandledRejection", () => console.error("[process] unhandledRejection"));
  const forwarding = createForwardingGuard();
  if (process.env.PROCESS_ROLE === "web") {
    channel("http.server.request.start").subscribe(message => {
      const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
      observeAssociation(request, response);
      const path = request.url ?? "";
      const name = forwarding.observe(request, response) ? "forward" : path.startsWith("/api/cron/") ? "cron" : path.startsWith("/api/") ? "api" : "page";
      response.once("close", start(name));
    });
  }
  let collections = 0, gcMs = 0;
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      collections++;
      gcMs += entry.duration;
    }
  });
  observer.observe({entryTypes: ["gc"]});
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();
  const timer = setInterval(() => {
    const { rss, heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage();
    const maxMs = Math.round(lag.max / 1e6), p99Ms = Math.round(lag.percentile(99) / 1e6);
    const work: string[] = [];
    for (const [name, counts] of workloads) {
      if (counts.active || counts.started || counts.peak) {
        const peak = Math.max(counts.peak, counts.active ? mb(heapUsed) : 0);
        work.push([name, counts.started, counts.active, peak].join(":"));
      }
      counts.started = counts.peak = 0;
    }
    const { loops, busy } = forwarding.sample();
    if (loops || busy) console.warn(`[action-guard] loops=${loops} busy=${busy}`);
    console[maxMs >= 1000 ? "warn" : "log"](
      `[process] pid=${process.pid} uptimeS=${Math.round(process.uptime())} rssMb=${mb(rss)} heapMb=${mb(heapUsed)}/${mb(heapTotal)} loopLagP99Ms=${p99Ms}` +
      ` loopLagMaxMs=${maxMs} limitMb=${mb(getHeapStatistics().heap_size_limit)} externalMb=${mb(external)} buffersMb=${mb(arrayBuffers)} handles=${process.getActiveResourcesInfo().length}` +
      ` at=${Date.now()} gc=${collections}/${Math.round(gcMs)} work=${work.join(",")}`
    );
    collections = gcMs = 0;
    lag.reset();
  }, intervalMs);
  timer.unref();
}
