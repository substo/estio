import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:https";
import { wireRecord } from "../../lib/auth/review-wire";
import { directReviewFields } from "./review-wire";
import type { supervisedReview } from "./review-supervisor";

type Route = Pick<ReturnType<typeof supervisedReview>, "handle" | "close">;
type Ordinary = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;

function refuse(res: ServerResponse, status: number) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { Connection: "close", "Cache-Control": "private, no-store" }).end();
}

// For an independently approved first TLS hop only. The caller owns the
// listening socket and supplies a separate, unsigned application handler.
// Neither the address nor a destination is read from the environment.
export function createReviewListener(tls: { cert: Buffer; key: Buffer }, route: Route, ordinary?: Ordinary) {
  let stopped = false;
  const server = createServer({
    cert: tls.cert, key: tls.key, minVersion: "TLSv1.2", ALPNProtocols: ["http/1.1"],
    handshakeTimeout: 10_000, headersTimeout: 10_000, requestTimeout: 20_000,
    connectionsCheckingInterval: 1000, maxHeaderSize: 16384, insecureHTTPParser: false,
  }, async (req, res) => {
    if (stopped) return refuse(res, 503);
    try {
      directReviewFields(req);
    } catch { return refuse(res, 400); }
    if (!req.url?.startsWith("/") || req.url.startsWith("//") || req.url.includes("#") ||
        !["GET", "HEAD", "POST"].includes(req.method ?? "")) return refuse(res, 400);

    // Match the exact raw target. Never normalize a path into a signed
    // request or fall back to ordinary traffic when signing fails.
    const target = req.method + " https://estio.co" + req.url;
    try {
      if (wireRecord.shape.target.safeParse(target).success) await route.handle(req, res);
      else if (ordinary) await ordinary(req, res);
      else refuse(res, 404);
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
