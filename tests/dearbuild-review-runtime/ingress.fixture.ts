import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { appendFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

// The instrumentation and the routes have separate webpack bundles.
type Observation = { target: string; action?: string };
const key = Symbol.for("fixture.review.ingress");
const shared = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<Observation | null> };
export const ingress = shared[key] ??= new AsyncLocalStorage<Observation | null>();

// Save only fixed classifications. Never emit request headers or bodies.
export function mark(stage: "route" | "null" | "absent" | "public" | "other" | "slot" | "rejected" | "navigation-denied" | "missing-sample" | "done") {
  appendFileSync("stages", stage + "\n");
}

export function observe() {
  channel("http.server.request.start").subscribe(message => {
    const { request: req, response } = message as { request: IncomingMessage; response: ServerResponse };
    ingress.enterWith(null);
    const port = req.headers["x-forwarded-port"];
    mark(port === undefined ? "absent" : port === "443" ? "public" : "other");
    const localPort = String(req.socket.localPort);
    response.once("finish", () => {
      if (req.headers["x-forwarded-port"] === localPort) mark("slot");
      mark("done");
    });
    const h = req.headers;
    if (process.env.REVIEW_BROWSER && req.method === "POST") {
      const field = h["x-dearbuild-review-action"];
      const known = typeof field === "string" && /^(begin|cancel|collect|issue|exchange|check|note|end)$/.test(field);
      const kind = req.url === "/studio/library" ? "form" : req.url === "/api/build/review" && known ? field : "other";
      appendFileSync("wire", kind + "\n");
    }
    if (req.method !== "POST" || !req.url || req.socket.remoteAddress !== "127.0.0.1" ||
        h.host !== "estio.co" || h["x-forwarded-host"] !== h.host || h["x-forwarded-proto"] !== "https" ||
        port !== "443" || new Set(req.rawHeaders.filter((_, i) => i % 2 === 0).map(k => k.toLowerCase())).size * 2 !== req.rawHeaders.length) return;
    const action = h["x-dearbuild-review-action"];
    if (typeof action === "string" || action === undefined) ingress.enterWith({ target: req.url, action });
  });
}
