/**
 * Studio Trends inbox: the browser's calls to /api/studio/trends. Every call carries X-Studio-Tenant.
 * A call happens only because a person acted (open, filter, decide, import, add) or the page first loaded. Nothing polls.
 */
export interface TrendsApiFailure {
  ok: false; status: number; error: string; reason?: string; linkReason?: string;
  current?: { state?: string; version: number; enabled?: boolean };
}
export type TrendsApiResult<T> = { ok: true; status: number; data: T } | TrendsApiFailure;

const NETWORK = "Trends could not be reached. Check your connection and try again.";

export async function trendsApi<T>(locationId: string, path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<TrendsApiResult<T>> {
  try {
    const response = await fetch(`/api/studio/trends/${path}`, {
      method: init.method ?? "GET", cache: "no-store",
      headers: { "X-Studio-Tenant": locationId, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    let body: Record<string, unknown> = {};
    try { body = await response.json(); } catch { /* A non-JSON failure gets the generic message below. */ }
    if (response.ok) return { ok: true, status: response.status, data: body as T };
    return {
      ok: false, status: response.status, error: typeof body.error === "string" && body.error ? body.error : "Trends could not finish this request. Try again later.",
      reason: typeof body.reason === "string" ? body.reason : undefined, linkReason: typeof body.linkReason === "string" ? body.linkReason : undefined,
      current: body.current && typeof body.current === "object" ? body.current as TrendsApiFailure["current"] : undefined,
    };
  } catch { return { ok: false, status: 0, error: NETWORK }; }
}
