import type { Socket } from "node:net";

// A dual-stack Next listener reports the same IPv4 loopback connection
// with an IPv6 prefix. Require both endpoints to use the same representation.
export function isReviewLoopback({ localAddress, remoteAddress }: Pick<Socket, "localAddress" | "remoteAddress">) {
  return localAddress === remoteAddress &&
    (localAddress === "127.0.0.1" || localAddress === "::ffff:127.0.0.1");
}
