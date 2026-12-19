import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as httpsServer, type ServerOptions } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import type { TestContext } from "node:test";
import type { Reply } from "./runtime.fixture";

// Browser routing intercepts requests before Chrome adds Fetch Metadata.
// Terminate TLS locally instead. This proxy never opens an upstream connection.
export async function loopback(t: TestContext, handle: (path: string, method: string,
  headers: Record<string, string>, body: Buffer) => Promise<Reply>) {
  const dir = mkdtempSync("/tmp/dearbuild-cert-");
  let options: ServerOptions;
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=offline.invalid", "-keyout", "key", "-out", "cert"], { cwd: dir, stdio: "ignore" });
    options = { key: readFileSync(dir + "/key"), cert: readFileSync(dir + "/cert") };
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const tls = httpsServer(options, async (req, res) => {
    if (req.headers.host !== "estio.co" || req.url === "/favicon.ico") return res.writeHead(404).end();
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const result = await handle(req.url!, req.method!, req.headers as Record<string, string>, Buffer.concat(chunks));
      res.writeHead(result.status, result.headers).end(result.body);
    } catch { res.destroy(); }
  });
  const proxy = createServer((_, res) => res.writeHead(403).end());
  const sockets = new Set<Socket>();
  proxy.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  proxy.on("connect", (req, socket, head) => {
    if (req.url !== "estio.co:443" || head.length) return socket.destroy();
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    tls.emit("connection", socket);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => {
    proxy.close();
    for (const socket of sockets) socket.destroy();
  });
  return "http://127.0.0.1:" + (proxy.address() as AddressInfo).port;
}
