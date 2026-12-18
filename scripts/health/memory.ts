import { workloads } from "../../lib/platform-health/report";
import type { Service } from "../../lib/platform-health/report";

// stdout and stderr arrive separately. Compare the embedded clock, and preserve
// the peak's own PID even if the latest observation is from a replacement.
export function memory(text: string) {
  const values = [...text.matchAll(/\[process\] pid=(\d+) uptimeS=\d+ rssMb=(\d+) heapMb=(\d+)\/\d+ loopLagP99Ms=(\d+)([^\r\n]*)/g)]
    .map(([,pid,rss,heap,lag,rest]) => ({
      pid: +pid, rss: +rss, heap: +heap, lag: +lag,
      at: Number(rest.match(/ at=(\d{13})\b/)?.[1] ?? 0),
      limit: Number(rest.match(/ limitMb=(\d+)\b/)?.[1] ?? 0),
      gc: rest.match(/ gc=(\d+)\/(\d+)/),
      work: rest.split(" work=")[1]?.split(",") ?? [],
    })).sort((a,b) => a.at - b.at);
  const last = values.at(-1);
  if (!last) return { heap: null, peak: null, rss: null, lag: null };
  let peak = last, gcCount = 0, gcMs = 0;
  const work: NonNullable<Service["work"]> = [];
  for (const v of values) {
    if (v.heap > peak.heap) peak = v;
    if (v.gc) {
      gcCount += +v.gc[1];
      gcMs += +v.gc[2];
    }
    for (const row of v.work) {
      const match = row.match(/^([a-z]+):(\d{1,9}):(\d{1,9}):(\d{1,9})$/);
      const name = workloads.find(w => w === match?.[1]);
      if (!name || !match) continue;
      const item = work.find(w => w.name === name) ?? {name, started: 0, active: 0, peak: 0};
      if (!work.includes(item)) work.push(item);
      item.started += +match[2];
      item.active = v === last ? +match[3] : 0;
      item.peak = Math.max(item.peak, +match[4]);
    }
  }
  return {
    heap: last.heap, rss: last.rss, lag: last.lag, pid: last.pid,
    peak: peak.heap, peakPid: peak.pid, peakAt: peak.at || undefined, limit: peak.limit || undefined,
    ...(values.some(v => v.gc) ? { gcCount, gcMs } : {}), ...(work.length ? { work } : {}),
  };
}
