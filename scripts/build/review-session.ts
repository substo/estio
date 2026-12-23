// Standalone first TLS hop. The operator supplies only an anonymous control
// socket, a pre-bound loopback listener and three private read-only files.
// Never start this process from Next, a deployment hook or the public proxy.
import { createPrivateKey, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { closeSync, fstatSync, readSync } from "node:fs";
import { Socket } from "node:net";
import { checkClosedWeb } from "./review-check";
import { createReviewListener } from "./review-listener";
import { privateReviewPort } from "./review-wire";
import { supervisedReview } from "./review-supervisor";

function requireInput(valid: unknown): asserts valid {
  if (!valid) throw Error("Review session unavailable");
}

function material(fd: number) {
  const stat = fstatSync(fd);
  requireInput(stat.isFile() && stat.uid === process.getuid?.() && !(stat.mode & 0o077) &&
    stat.size > 0 && stat.size <= 65536);
  const bytes = Buffer.alloc(stat.size);
  try {
    requireInput(readSync(fd, bytes, 0, bytes.length, 0) === bytes.length);
    return bytes;
  } finally { closeSync(fd); }
}

async function serve() {
  const slot = process.argv[2];
  const checkOnly = process.argv.length === 4 && process.argv[3] === "--check-closed";
  requireInput(process.getuid?.() && (process.argv.length === 3 || checkOnly) && (slot === "3001" || slot === "3002"));
  requireInput(fstatSync(3).isSocket() && fstatSync(4).isSocket());
  const control = new Socket({ fd: 3, readable: true, writable: true });
  requireInput(!control.remoteFamily && !control.localAddress);
  const cert = material(5);
  const leaf = new X509Certificate(cert);
  requireInput(leaf.checkHost("estio.co", { subject: "never", wildcards: false }) === "estio.co" &&
    Date.parse(leaf.validFrom) <= Date.now() && Date.now() < Date.parse(leaf.validTo));
  const secret = material(7);
  const signer = createPrivateKey({ key: secret, format: "der", type: "pkcs8" });
  secret.fill(0);
  requireInput(signer.asymmetricKeyType === "ed25519" && !leaf.checkPrivateKey(signer));
  const key = material(6);
  requireInput(leaf.checkPrivateKey(createPrivateKey(key)));

  const port = slot === "3001" ? 3001 : 3002;
  if (checkOnly) {
    // The operator owns the bound socket throughout this check. No listen(),
    // HTTP forwarding or operator opening is possible in this process.
    closeSync(4);
    key.fill(0);
    control.setTimeout(5000, () => control.destroy());
    let line = "";
    for await (const bytes of control) {
      requireInput(Buffer.isBuffer(bytes) && line.length + bytes.length <= 1024);
      line += bytes.toString("latin1");
    }
    requireInput(await checkClosedWeb(line, port, signer));
    requireInput(Date.now() < Date.parse(leaf.validTo));
    process.stdout.write("checked\n");
    return;
  }
  const route = supervisedReview(control, port, signer, "private");
  const listener = createReviewListener({ cert, key }, route, "private");
  key.fill(0);
  const { server } = listener;
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    listener.close();
    // Bound a stalled downstream without cutting off an admitted Save.
    setTimeout(() => process.exit(1), 70_000).unref();
  }
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  process.stdout.once("error", stop);
  void route.closed.then(stop);
  requireInput(await route.ready && !stopping);
  // A new connection cannot run its request handler until this synchronous
  // address check completes. A mismatched descriptor terminates the process.
  const listening = once(server, "listening");
  server.listen({ fd: 4 });
  const bound = server.address();
  requireInput(bound && typeof bound !== "string" && bound.address === "127.0.0.1" && bound.port === privateReviewPort);
  await listening;
  requireInput(!stopping && server.listening && !control.destroyed);
  // Long-lived keep-alive connections must retire with the certificate.
  function checkExpiry() {
    const remaining = Date.parse(leaf.validTo) - Date.now();
    if (remaining <= 0) return stop();
    if (!stopping) setTimeout(checkExpiry, Math.min(remaining, 60_000)).unref();
  }
  checkExpiry();
  requireInput(!stopping);
  const closed = once(server, "close");
  process.stdout.write("ready\n");
  await closed;
}

// Fixed output only. TLS errors can contain private material or local paths.
if (require.main === module) {
  void serve().catch(() => process.exit(1));
}
