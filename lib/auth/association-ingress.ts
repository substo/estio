import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage, ServerResponse } from "node:http";
import { associationAuthority, associationCandidate } from "./association-request";
import { associationPath, isOwnerPost, type OwnerPostPath } from "./host-routing-policy";

// The Node observer and route are separate bundles in the same process.
// Retain only the exact operation and listener port, never a request, session or header value.
const key = Symbol.for("estio.association.ingress.v1");
type Operation = "default" | "routing" | "pin" | "audit";
type Binding = { port: number; path: OwnerPostPath; operation: Operation };
const scope = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<Binding | null> };
const current = scope[key] ??= new AsyncLocalStorage<Binding | null>();

const operationHeader = "x-dearbuild-routing";
function operationFor(path: OwnerPostPath, marker: string | null): Operation | undefined {
  if (marker === null) return "default";
  if (path !== associationPath) return;
  switch (marker) {
    case "v1": return "routing";
    case "pin-v1": return "pin";
    case "audit-v1": return "audit";
  }
}

// Reject duplicates and unrecognized fields before Next can merge or strip
// routing, forwarding, Clerk, method or identity overrides.
const fields = new Set([
  "host", "origin", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest", "referer", "cookie",
  "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-for",
  "accept", "accept-language", "accept-encoding", "content-type", "content-length", "transfer-encoding",
  "user-agent", "connection", "cache-control", "pragma", "priority", "sec-ch-ua", "sec-ch-ua-mobile",
  "sec-ch-ua-platform", "cf-connecting-ip", "cf-ray", "cf-ipcountry", "cf-visitor", "cdn-loop", "via",
]);

export function observeAssociation(req: IncomingMessage, res: ServerResponse) {
  current.enterWith(null);
  if (req.method !== "POST" || !req.url || !isOwnerPost(req.url)) return;
  try {
    const { remoteAddress, localPort } = req.socket;
    if (!localPort || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remoteAddress ?? "")) return;
    const h = new Headers();
    let operation: Operation = "default";
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i].toLowerCase();
      if (h.has(name)) return;
      if (name === operationHeader) {
        // Check the original value before Headers can normalize it.
        const selected = operationFor(req.url, req.rawHeaders[i + 1]);
        if (!selected) return;
        operation = selected;
      } else if (!fields.has(name)) return;
      h.set(name, req.rawHeaders[i + 1]);
    }
    if (!associationAuthority(h) || h.get("x-forwarded-port") !== "443" ||
        (h.has("connection") && !/^(?:close|keep-alive)$/i.test(h.get("connection")!))) return;
    const binding = { port: localPort, path: req.url, operation };
    res.once("close", () => { binding.port = 0; });
    current.enterWith(binding);
  } catch {
    // A diagnostic subscriber must never throw into Node's HTTP server.
  }
}

export function associationRequestBound(request: Request, path: OwnerPostPath = associationPath) {
  if (!associationCandidate(request, path)) return false;
  const operation = operationFor(path, request.headers.get(operationHeader));
  if (!operation) return false;
  const observation = current.getStore();
  if (observation === undefined) {
    if (path !== associationPath && [...request.headers.keys()].some(name => !fields.has(name))) return false;
    return request.url === "https://estio.co" + path;
  }
  return !!observation?.port && observation.path === path && observation.operation === operation &&
    request.url === "https://localhost:" + observation.port + path;
}
