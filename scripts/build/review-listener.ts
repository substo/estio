import type { ServerResponse } from "node:http";
import { createServer } from "node:https";
import { wireRecord } from "../../lib/auth/review-wire";
import { directReviewFields, type ReviewTransport } from "./review-wire";
import type { supervisedReview } from "./review-supervisor";

type Route = Pick<ReturnType<typeof supervisedReview>, "handle" | "ordinary" | "close">;

function refuse(res: ServerResponse, status: number) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { Connection: "close", "Cache-Control": "private, no-store" }).end();
}

// For an independently approved first TLS hop only. The caller owns the
// listening socket. Signed and ordinary requests share the same supervisor.
// Neither the address nor a destination is read from the environment.
export function createReviewListener(tls: { cert: Buffer; key: Buffer }, route: Route,
  transport: ReviewTransport = "direct") {
  let stopped = false;
  const server = createServer({
    cert: tls.cert, key: tls.key, minVersion: "TLSv1.2", ALPNProtocols: ["http/1.1"],
    handshakeTimeout: 10_000, headersTimeout: 10_000, requestTimeout: 20_000,
    connectionsCheckingInterval: 1000, maxHeaderSize: 16384, insecureHTTPParser: false,
  }, async (req, res) => {
    if (stopped) return refuse(res, 503);
    try {
      directReviewFields(req, transport);
    } catch { return refuse(res, 400); }
    if (!req.url?.startsWith("/") || req.url.startsWith("//") || req.url.includes("#") ||
        !["GET", "HEAD", "POST"].includes(req.method ?? "")) return refuse(res, 400);

    // A Mac route keeps one TLS connection for its entire lifetime. This
    // local pulse never reaches Next, creates no proof and accepts no cookie.
    if (transport === "private" && req.method === "HEAD" && req.url === "/.well-known/estio-review") {
      if (req.rawHeaders.length !== 6 || req.headers.connection !== "keep-alive" ||
          req.headers["cache-control"] !== "no-store") return refuse(res, 400);
      res.writeHead(204, { "Cache-Control": "private, no-store", "X-Estio-Review-Route": "1" });
      return res.end();
    }

    // Match the exact raw target. Never normalize a path into a signed
    // request or fall back to ordinary traffic when signing fails.
    const target = req.method + " https://estio.co" + req.url;
    try {
      if (wireRecord.shape.target.safeParse(target).success) await route.handle(req, res);
      else await route.ordinary(req, res);
    } catch { refuse(res, 502); }
  });
  // Enforce the byte limit without silently discarding fields at Node's
  // header count limit. Never send 100 Continue before inspecting a request.
  server.maxHeadersCount = 0;
  server.on("checkContinue", (_, res) => refuse(res, 417));
  server.on("checkExpectation", (_, res) => refuse(res, 417));
  server.on("connect", (_, socket) => socket.destroy());
  server.on("upgrade", (_, socket) => socket.destroy());
  function withdraw() {
    if (stopped) return;
    stopped = true;
    route.close();
  }
  server.once("close", withdraw);
  server.once("error", withdraw);
  return {
    server,
    close() {
      // Withdraw before waiting for connections to drain. Never replay a
      // submitted write or destroy its pending upstream reply on shutdown.
      withdraw();
      if (server.listening) server.close();
    },
  };
}
