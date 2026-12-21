import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename } from "node:path";
import { publication, type Publication } from "@/lib/build/release-publication";
import { bindReviewListener, observeReviewListener } from "@/lib/build/serving-review-evidence";
import { artifact } from "./artifact.fixture";

// The instrumentation and the routes have separate webpack bundles.
type Observation = {
  originalTarget: string; action?: string; activePort: 3001 | 3002; generation: string;
  routed: Publication; form: string; request?: Request;
};
const key = Symbol.for("fixture.review.ingress");
const build = Symbol.for("fixture.review.loaded");
const shared = globalThis as typeof globalThis & { [build]?: Publication; [key]?: AsyncLocalStorage<Observation | null> };
export const startup = () => shared[build];
export const ingress = shared[key] ??= new AsyncLocalStorage<Observation | null>();

export function enterRoute(request: Request) {
  const observed = ingress.getStore();
  if (observed && !observed.request) observed.request = request;
  if (observed && existsSync("unbound")) {
    if (request.url === "https://localhost:" + observed.activePort + observed.originalTarget) {
      appendFileSync("unbound", "listener\n");
    }
    return;
  }
  bindReviewListener(request);
}

// Save only fixed classifications. Never emit request headers or bodies.
export function mark(stage: "route" | "null" | "absent" | "public" | "other" | "slot" | "rejected" | "navigation-denied" | "missing-sample" | "done") {
  appendFileSync("stages", stage + "\n");
}

export function observe() {
  if (process.env.REVIEW_FIXTURE !== "reserved") return observeRequests(null);
  const loaded = Object.freeze(publication.parse({ ...artifact(process.cwd()), revision: process.env.ESTIO_WEB_REVISION,
    slot: basename(process.cwd()).replace(/^estio-app-/, ""), at: process.env.REVIEW_AT }));
  shared[build] = loaded;
  writeFileSync("startup.json", JSON.stringify(loaded), { mode: 0o600 });
  if (process.env.DEARBUILD_REPORTED_SELECTION_ENABLED !== "1") observeRequests(loaded);
}

function observeRequests(loaded: Publication | null) {
  channel("http.server.request.start").subscribe(message => {
    const { request: req, response } = message as { request: IncomingMessage; response: ServerResponse };
    observeReviewListener(req, response);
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
    const activePort = req.socket.localPort;
    if (!loaded || (activePort !== 3001 && activePort !== 3002) || Array.isArray(action) ||
        (req.url !== "/api/build/review" && req.url !== "/studio/library")) return;
    try {
      // Snapshot the route and opening before Next or any wait. The routing
      // record must point to the slot that actually accepted this connection.
      const routed = publication.parse(JSON.parse(readFileSync("route.json", "utf8")));
      if (routed.slot !== (activePort === 3001 ? "blue" : "green")) return;
      const observation: Observation = { originalTarget: req.url, action, activePort, routed,
        generation: readFileSync("opening", "utf8"), form: "" };
      if (req.url === "/studio/library" && h["content-length"] === "75") {
        // Listen passively. Readable.on("data") would start flowing before Next.
        EventEmitter.prototype.on.call(req, "data", (chunk: Buffer) => {
          if (observation.form.length <= 75) observation.form += chunk.subarray(0, 76).toString("latin1");
        });
      }
      response.once("close", () => { observation.request = undefined; observation.form = ""; });
      ingress.enterWith(observation);
    } catch { /* Missing opening or invalid routing data stays closed. */ }
  });
}
