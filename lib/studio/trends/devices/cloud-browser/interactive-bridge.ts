import { connect, createServer, type ListenOptions, type Socket } from "node:net";

/** Copies only to the per-lease relay. A failed check or dial closes the stream. */
export async function openBrowserBridge(listen: ListenOptions, target: () => Promise<Socket>, signal: AbortSignal) {
  const sockets = new Set<Socket>();
  const server = createServer({ pauseOnConnect: true }, local => {
    local.on("error", () => local.destroy());
    if (signal.aborted || sockets.size >= 32) return local.destroy();
    sockets.add(local);
    local.once("close", () => sockets.delete(local));
    void target().then(remote => {
      if (signal.aborted || local.destroyed) return remote.destroy();
      sockets.add(remote);
      remote.on("error", () => remote.destroy());
      remote.once("close", () => { sockets.delete(remote); local.destroy(); });
      local.once("close", () => remote.destroy());
      local.pipe(remote).pipe(local);
      local.resume();
    }).catch(() => local.destroy());
  });
  const close = () => {
    signal.removeEventListener("abort", close);
    server.close();
    for (const socket of sockets) socket.destroy();
  };
  signal.throwIfAborted();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.once("close", () => reject(new Error("Relay closed")));
      server.listen({ ...listen, signal }, resolve);
    });
    server.on("error", close);
    signal.addEventListener("abort", close, { once: true });
    signal.throwIfAborted();
    return { close, address: server.address() };
  } catch (error) {
    close();
    throw error;
  }
}

export function relaySocket(port: number) {
  return connect({ host: "127.0.0.1", port, family: 4 });
}
