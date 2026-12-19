import { setTimeout as sleep } from "node:timers/promises";
import type { ProbeFailure, ProbeFailures } from "../../lib/platform-health/report";

const urls = { estio: "https://estio.co/api/health", substo: "https://substo.com/" } as const;

async function attempt(site: keyof typeof urls, timeout: number, request: typeof fetch): Promise<ProbeFailure | null> {
  const signal = AbortSignal.timeout(timeout);
  try {
    const r = await request(urls[site], { redirect: "manual", cache: "no-store", signal });
    if (!r.ok || site === "substo" || Number(r.headers.get("content-length")) > 2048) {
      await r.body?.cancel();
      if (!r.ok) return r.status >= 100 && r.status <= 599 ? r.status : "network error";
      return site === "substo" && r.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "text/html"
        ? null
        : "invalid response";
    }
    const reader = r.body?.getReader();
    if (!reader) return "invalid response";
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 2048) {
        await reader.cancel();
        return "invalid response";
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString())?.status === "ok" ? null : "invalid response";
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === "TimeoutError")) return "timeout";
    return error instanceof SyntaxError ? "invalid response" : "network error";
  }
}

// Each site has its own confirmation window. A healthy site never waits for a retry of its own.
export async function checkSites(
  timeout = 6000,
  request: typeof fetch = fetch,
  pause: (ms: number) => Promise<void> = sleep,
) {
  const failures: ProbeFailures = {};
  async function check(site: keyof typeof urls) {
    const first = await attempt(site, timeout, request);
    if (first === null) return true;
    await pause(5000);
    const second = await attempt(site, timeout, request);
    if (second === null) return true;
    failures[site] = [first, second];
    return false;
  }
  const [estio, substo] = await Promise.all([check("estio"), check("substo")]);
  return { estio, substo, failures };
}
