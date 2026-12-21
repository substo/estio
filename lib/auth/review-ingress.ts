import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage, ServerResponse } from "node:http";
import { reviewEnabled } from "./dearbuild-review-http";
import { documentHeader, reviewNavigation } from "./review-navigation";

type Path = "/dearbuild" | "/studio/library";
type Observation = { path: Path | null };

// Instrumentation and the App Router are separate bundles in one Node process.
const key = Symbol.for("estio.review.ingress.v1");
const scope = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<Observation | null> };
const current = scope[key] ??= new AsyncLocalStorage<Observation | null>();

// A narrow pilot. Unknown fields, duplicates, aliases, internal routing,
// conditional fetches, Flight and all prefetch variants fail closed.
const fields = new Set([
  "host", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-for",
  "accept", "accept-encoding", "accept-language", "connection", "cookie", "origin", "referer",
  "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest", "sec-fetch-user", "user-agent",
  "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform", "upgrade-insecure-requests", "priority",
]);

// The caller must independently verify the untouched original request at
// the first trusted hop. Never populate this argument from a request header.
export function classifyReviewIngress(
  req: Pick<IncomingMessage, "method" | "url" | "rawHeaders">,
  verifiedOriginal?: string | null,
): Path | null {
  const { url, rawHeaders } = req;
  if (req.method !== "GET" || (url !== "/dearbuild" && url !== "/studio/library") ||
      verifiedOriginal !== "GET https://estio.co" + url || rawHeaders.length % 2) return null;
  const h = new Headers();
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const name = rawHeaders[i].toLowerCase(), value = rawHeaders[i + 1];
    // A verified dashboard request can pass through the local Caddy hop.
    // Via never supplies origin evidence. Reject duplicates and proxy chains.
    const via = url === "/dearbuild" && name === "via" && (value === "1.1 Caddy" || value === "2.0 Caddy");
    if ((!fields.has(name) && !via) || h.has(name) || !value || /[^\x20-\x7e]/.test(value)) return null;
    h.set(name, value);
  }
  // Next can supply its listener port when this field is absent.
  if (h.get("x-forwarded-port") !== "443" || h.get("x-forwarded-for")?.includes(",") ||
      (h.has("connection") && !/^(?:close|keep-alive)$/i.test(h.get("connection")!))) return null;
  return reviewNavigation(url, h) ? url : null;
}

// Call synchronously for EVERY http.server.request.start, even on keep-alive.
// An absent, failed or mismatched verifier leaves the ordinary page alone.
export function observeReviewIngress(
  req: IncomingMessage, res: ServerResponse,
  verify?: (request: IncomingMessage) => string | null,
) {
  current.enterWith(null);
  if (!verify || !reviewEnabled() || (req.url !== "/dearbuild" && req.url !== "/studio/library")) return;
  try {
    const path = classifyReviewIngress(req, verify(req));
    if (!path) return;
    const observation: Observation = { path };
    res.once("close", () => { observation.path = null; });
    current.enterWith(observation);
  } catch {
    // A diagnostics subscriber must not throw into Node's HTTP server.
  }
}

// Require both observations before getReviewHostHint. Neither grants access.
export function isReviewIngress(path: Path, headers: Headers) {
  return reviewEnabled() && current.getStore()?.path === path &&
    headers.get(documentHeader) === "continued:" + path && reviewNavigation(path, headers);
}
