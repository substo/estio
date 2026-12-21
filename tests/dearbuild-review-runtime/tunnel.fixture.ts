import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { existsSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { chromium } from "playwright";
import { proxy, type build, type Slot } from "./runtime.fixture";

// CONNECT carries untouched TLS records. Only the selected local endpoint terminates TLS.
export async function launch(t: TestContext, fixture: ReturnType<typeof build>, slot: Slot) {
  return connectBrowser(t, fixture, await proxy(t, fixture, slot, "candidate"));
}

export async function connectBrowser(t: TestContext, fixture: ReturnType<typeof build>, {port, ca}: {port: number; ca: Buffer}) {
  const key = new X509Certificate(ca).publicKey.export({ type: "spki", format: "der" });
  const pin = createHash("sha256").update(key).digest("base64");
  const drop = join(fixture.cwd, "disconnect");
  let dropped = 0;
  const tunnel = createServer((_, res) => res.writeHead(403).end());
  const sockets = new Set<Socket>();
  tunnel.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  tunnel.on("connect", (req, downstream, head) => {
    if (req.url !== "estio.co:443" || head.length) return downstream.destroy();
    const upstream = connect(port, "127.0.0.1", () => {
      downstream.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      downstream.pipe(upstream);
    });
    const close = () => { upstream.destroy(); downstream.destroy(); };
    upstream.on("error", close).on("close", close);
    downstream.on("error", close).on("close", close);
    upstream.on("data", chunk => {
      // The private route arms this only after a committed Note returned its receipt.
      if (existsSync(drop)) {
        unlinkSync(drop);
        dropped++;
        close();
      } else if (!downstream.write(chunk)) {
        upstream.pause();
        downstream.once("drain", () => upstream.resume());
      }
    });
  });
  tunnel.listen(0, "127.0.0.1");
  await once(tunnel, "listening");
  t.after(() => {
    tunnel.close();
    for (const socket of sockets) socket.destroy();
  });
  const browser = await chromium.launch({ channel: "chrome",
    proxy: { server: "http://127.0.0.1:" + (tunnel.address() as AddressInfo).port },
    args: ["--disable-gpu", "--disable-background-networking", "--disable-quic",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--ignore-certificate-errors-spki-list=" + pin] });
  t.after(() => browser.close());
  return { browser, dropped: () => dropped };
}
