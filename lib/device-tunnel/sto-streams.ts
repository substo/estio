import { lookup } from "node:dns/promises";
import { createConnection, type Socket } from "node:net";
import { allPublic } from "../studio/trends/devices/relay-policy";
import { DEFAULT_DEVICE_TUNNEL_ALLOWED_SUFFIXES, isAllowedTunnelTarget } from "./policy";

export type StoFrame = { type: string; streamId?: string; host?: string; port?: number; data?: string; ok?: boolean };
const resolveHost = async (host: string) => (await lookup(host, { all: true })).map(row => row.address);

// Shared by the selected companion and the last-resort server. Neither side
// accepts a listener tag, an arbitrary destination or a second DNS lookup.
export function stoStreams(reply: (frame: StoFrame) => void, resolve = resolveHost, connect = createConnection) {
  type Stream = { socket?: Socket; timeout?: NodeJS.Timeout; open: boolean };
  const streams = new Map<string, Stream>();
  function end(id: string, notify = false) {
    const entry = streams.get(id);
    if (!entry) return;
    streams.delete(id);
    clearTimeout(entry.timeout);
    entry.socket?.destroy();
    if (notify) reply(entry.open ? { type: "close", streamId: id } : { type: "open_result", streamId: id, ok: false });
  }
  async function handle(frame: StoFrame) {
    const id = frame.streamId;
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) return;
    const existing = streams.get(id);
    if (frame.type === "close") return end(id);
    if (frame.type === "data") {
      if (!existing?.open || !existing.socket || !frame.data || frame.data.length > 512 * 1024 ||
          existing.socket.writableLength > 1024 * 1024) return end(id, true);
      existing.socket.write(Buffer.from(frame.data, "base64"));
      return;
    }
    if (frame.type !== "open" || existing) return;
    const { host, port } = frame;
    if ("listener" in frame || streams.size >= 64 || typeof host !== "string" || host.length > 253 ||
        host.split(".").some(label => !/^[a-z0-9-]{1,63}$/i.test(label)) || port !== 443 ||
        !isAllowedTunnelTarget({ host, port, allowedSuffixes: DEFAULT_DEVICE_TUNNEL_ALLOWED_SUFFIXES })) {
      return reply({ type: "open_result", streamId: id, ok: false });
    }
    const entry: Stream = { open: false };
    streams.set(id, entry);
    const stop = () => { if (streams.get(id) === entry) end(id, true); };
    entry.timeout = setTimeout(stop, 12_000);
    try {
      const addresses = await resolve(host);
      if (streams.get(id) !== entry) return;
      if (!allPublic(addresses)) return stop();
      // Prefer IPv4 where IPv6 is advertised but not routed.
      const address = addresses.find(ip => !ip.includes(":")) ?? addresses[0];
      const socket = entry.socket = connect({ host: address, port });
      socket.on("error", stop).on("close", stop).setTimeout(240_000, stop);
      socket.once("connect", () => {
        if (streams.get(id) !== entry) return socket.destroy();
        clearTimeout(entry.timeout);
        entry.open = true;
        reply({ type: "open_result", streamId: id, ok: true });
      });
      socket.on("data", data => {
        if (streams.get(id) === entry) reply({ type: "data", streamId: id, data: data.toString("base64") });
      });
    } catch { stop(); }
  }
  return { handle, close() { for (const id of streams.keys()) end(id); } };
}
