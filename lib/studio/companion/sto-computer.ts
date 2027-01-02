import { WebSocket } from "ws";
import { stoStreams } from "../../device-tunnel/sto-streams";

type Grant = { endpoint: string; token: string; policy: string };

export function trustedStoGateway(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "wss:" && !url.username && !url.password && !url.port &&
      !url.search && !url.hash && url.pathname === "/device-tunnel/v1/device" &&
      (url.hostname === "estio.co" || url.hostname.endsWith(".estio.co"));
  } catch { return false; }
}

// The device's long-lived credential stays on the existing heartbeat channel.
export function computerRelay(signal: AbortSignal) {
  let link: WebSocket | undefined;
  let policy: string | undefined;
  let stopStreams: (() => void) | undefined;
  let timer: NodeJS.Timeout | undefined;
  function stop() {
    clearTimeout(timer);
    stopStreams?.();
    stopStreams = undefined;
    link?.terminate();
    link = undefined;
  }
  signal.addEventListener("abort", stop, { once: true });
  return (grant?: Grant) => {
    if (!grant || signal.aborted || process.platform !== "darwin" || !trustedStoGateway(grant.endpoint)) return stop();
    if (policy !== grant.policy || link?.url !== grant.endpoint) stop();
    clearTimeout(timer);
    timer = setTimeout(stop, 75_000);
    if (link && link.readyState <= WebSocket.OPEN) return;
    policy = grant.policy;
    const ws = link = new WebSocket(grant.endpoint, { headers: {
      authorization: "Bearer " + grant.token, "X-STO-Computer": "1",
    }, handshakeTimeout: 10_000, maxPayload: 512 * 1024, followRedirects: false, perMessageDeflate: false });
    const send = (frame: object) => {
      if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 2 * 1024 * 1024) return ws.terminate();
      ws.send(JSON.stringify(frame));
    };
    const streams = stoStreams(send);
    stopStreams = streams.close;
    ws.on("error", () => ws.terminate());
    ws.on("close", () => { streams.close(); if (link === ws) link = undefined; });
    ws.on("message", data => {
      if (link !== ws) return;
      try {
        const frame = JSON.parse(data.toString());
        if (frame.type === "ping") send({ type: "pong" });
        else if (frame.type !== "ready") void streams.handle(frame).catch(() => ws.terminate());
      } catch { ws.terminate(); }
    });
  };
}
