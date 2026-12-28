import "server-only";
import { isReviewLoopback } from "../auth/review-loopback";
import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { reportFormat, reportHeader } from "../auth/dearbuild-review-http";
import { readLocalReleaseEvidence } from "./release-evidence";
import { publication } from "./release-publication";
import { samePublication } from "./review-document-evidence";
import type { ReadLaunchAdmission, ReservedNoteEvidence } from "./review-launch-evidence";
import { readReviewPublication } from "./review-publication-admission";

const origin = z.literal("https://estio.co");
const library = z.literal("/studio/library");
const actions = z.enum(["begin", "cancel", "collect", "exchange", "note"]);
const observed = z.object({
  request: z.instanceof(Request),
  generation: z.string().regex(/^[a-f0-9]{32}$/),
}).strict();
const route = observed.extend({
  method: z.literal("POST"), origin, routed: publication, activePort: z.union([z.literal(3001), z.literal(3002)]),
});
const ingress = z.union([
  route.extend({ originalTarget: z.literal("/api/build/review"), action: actions }),
  route.extend({ originalTarget: library, action: z.literal("render"), form: z.string().regex(/^reserved=[0-9a-f]{64}\r\n$/) }),
]);
const response = observed.extend({
  artifact: publication, view: z.literal("saved-sources"),
  scope: z.object({
    projectId: z.literal("estio-pilot"), reviewerId: z.string().min(1), locationId: z.string().min(1),
    environment: z.literal("production"), edition: z.literal("estio"), origin, routeTemplate: library,
  }).strict(),
});
const responder = z.union([
  response.extend({ action: actions }),
  response.extend({ action: z.literal("render"), initialDocument: z.literal(true) }),
]);

// Only a trusted, isolated Node listener may supply this pre-Next observation.
// Instrumentation and route handlers are separate bundles in the same process.
type Listener = { request?: Request; rawHeaders?: readonly string[]; matches: (input: z.infer<typeof ingress>) => boolean };
const key = Symbol.for("estio.review.serving.listener.v1");
const shared = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<Listener | null> };
const listener = shared[key] ??= new AsyncLocalStorage<Listener | null>();
const actionHeader = "x-dearbuild-review-action";
const fields = new Set([
  "host", "origin", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest", "sec-fetch-user", "referer", "cookie",
  "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-for", "via", "connection",
  "accept", "accept-language", "accept-encoding", "content-type", "content-length", "upgrade-insecure-requests",
  "user-agent", "cache-control", "pragma", "priority", "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform",
  "x-studio-tenant", actionHeader, reportHeader, "x-dearbuild-review-launch", "x-dearbuild-review-proof", "x-dearbuild-review-document",
]);

function publicAuthority(h: Headers) {
  return h.get("host") === "estio.co" && h.get("origin") === "https://estio.co" &&
    h.get("x-forwarded-host") === "estio.co" && h.get("x-forwarded-proto") === "https" &&
    h.get("x-forwarded-port") === "443" && h.get("sec-fetch-site") === "same-origin" &&
    !h.has("forwarded") && !h.has("authorization") && !h.has("proxy-authorization");
}

export function observeReviewListener(req: IncomingMessage, res: ServerResponse) {
  listener.enterWith(null);
  try {
    const { socket, url: target } = req;
    const port = socket.localPort;
    if (req.method !== "POST" || (target !== "/api/build/review" && target !== "/studio/library") ||
        !isReviewLoopback(socket) ||
        (port !== 3001 && port !== 3002) || res.req !== req) return;
    if (req.rawHeaders.length % 2) return;
    const raw = new Headers();
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i].toLowerCase();
      if (!fields.has(name) || raw.has(name)) return;
      raw.set(name, req.rawHeaders[i + 1]);
    }
    if (!publicAuthority(raw)) return;
    const action = raw.get(actionHeader);
    if (raw.has(reportHeader) && (target !== "/api/build/review" || action !== "note" ||
        !reportFormat.test(raw.get(reportHeader)!))) return;
    // Node assigns res.socket after the request-start event. Require the exact
    // pairing when the handler samples, including after each lock wait.
    // Node's stream cleanup can null IncomingMessage.socket after Next reads
    // the body. Only accept that completed case with the original client alias
    // and the live response still attached to this very same socket.
    const connected = () => req.socket === socket ||
      (req.socket === null && req.complete && req.readableEnded && "client" in req && req.client === socket);
    const binding: Listener = {
      rawHeaders: raw.has(reportHeader) ? Object.freeze(req.rawHeaders.slice()) : undefined,
      matches: ({ request, activePort, originalTarget }) =>
        binding.request === request && !req.aborted && connected() && res.req === req && res.socket === socket &&
        !socket.destroyed && !res.destroyed && !res.writableEnded && socket.localPort === port &&
        port === activePort && target === originalTarget && request.url === "https://localhost:" + port + target &&
        publicAuthority(request.headers) && action === request.headers.get(actionHeader) &&
        raw.get(reportHeader) === request.headers.get(reportHeader),
    };
    res.once("close", () => { binding.request = undefined; binding.rawHeaders = undefined; });
    listener.enterWith(binding);
  } catch { /* Invalid raw input must not throw into a diagnostics subscriber. */ }
}

// Call exactly once at the trusted route entry, before any asynchronous work.
// A later service call cannot attach another Request to the same observation.
export function bindReviewListener(request: Request) {
  const binding = listener.getStore();
  if (!binding || binding.request) return false;
  binding.request = request;
  return true;
}

// Only the bound route may read the original fields. Never reconstruct them
// from Next headers, which can collapse duplicate values.
export function originalReviewHeaders() {
  const binding = listener.getStore();
  return binding?.request && binding.rawHeaders ? { request: binding.request, rawHeaders: binding.rawHeaders } : null;
}

// Both readers must independently identify the current request from trusted
// server context. Never pass them the expected request, scope or publication.
// This sample establishes no selection evidence.
export function servingReviewEvidence(request: Request, readIngress: () => z.infer<typeof ingress> | null,
  readResponder: () => z.infer<typeof responder> | null) {
  const binding = listener.getStore();
  async function sample(...[scope, tx]: Parameters<ReadLaunchAdmission>) {
    try {
      const gate = await readReviewPublication(async () => {
        const local = await readLocalReleaseEvidence();
        return local.status === "local-match" ? local.current : null;
      }, tx);
      if (!gate) return null;

      // Sample synchronously after the admission lock and filesystem waits.
      // The handler request can disqualify an observation, never supply one.
      const input = ingress.parse(readIngress());
      const output = responder.parse(readResponder());
      if (request !== input.request || request !== output.request || request.signal.aborted ||
          request.method !== input.method || listener.getStore() !== binding ||
          !(binding === undefined ? request.url === input.origin + input.originalTarget : binding?.matches(input)) ||
          request.headers.get(actionHeader) !== (input.action === "render" ? null : input.action) ||
          input.action !== output.action || !Object.isFrozen(scope) || !isDeepStrictEqual(output.scope, scope) ||
          input.generation !== gate.generation || output.generation !== gate.generation ||
          input.activePort !== (gate.serving.slot === "blue" ? 3001 : 3002) ||
          !samePublication(input.routed, gate.serving) || !samePublication(output.artifact, gate.serving)) return null;

      const common = { ...gate, origin: input.origin, method: input.method, routeTemplate: output.scope.routeTemplate,
        view: output.view };
      return { common, input, output };
    } catch {
      return null;
    }
  }

  const read: ReadLaunchAdmission = async (...args) => {
    const value = await sample(...args);
    if (!value) return null;
    const { common, input, output } = value;
    if (input.action === "note") return null;
    if (input.action !== "render") return { ...common, action: input.action, originalTarget: input.originalTarget };
    if (output.action !== "render") return null;
    return { ...common, action: input.action, originalTarget: input.originalTarget,
      initialDocument: output.initialDocument, form: input.form, rendered: output.artifact };
  };
  const readAdmission: ReservedNoteEvidence["readAdmission"] = async (...args) => {
    const value = await sample(...args);
    if (!value || value.input.action !== "note") return null;
    return { ...value.common, action: value.input.action, originalTarget: value.input.originalTarget };
  };
  return { read, readAdmission };
}
