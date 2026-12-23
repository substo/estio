import { randomBytes, sign, type KeyObject } from "node:crypto";
import { get } from "node:http";
import { checkHeader, checkMessage, checkReceipt, receiptHeader, recentCheck, type WebPort } from "../../lib/auth/review-check";
import { publication, type Publication } from "../../lib/build/release-publication";
import { destination } from "./review-wire";

// Only the supervisor can request this probe. Never forward a browser request,
// follow a redirect or pass any part of the private operator frame to Next.
export async function checkServingWeb(line: string, port: WebPort, key: KeyObject) {
  const { generation, routed } = destination(line, port);
  return probe(port, key, generation, routed);
}

export async function checkClosedWeb(line: string, port: WebPort, key: KeyObject) {
  const routed = publication.parse(JSON.parse(line));
  const {at,buildId,fingerprint,revision,slot} = routed;
  if (line !== JSON.stringify({at,buildId,fingerprint,revision,slot}) + "\n" ||
      (slot === "blue" ? 3001 : 3002) !== port) return false;
  return probe(port, key, "closed", routed);
}

async function probe(port: WebPort, key: KeyObject, generation: string, routed: Publication) {
  const closed = generation === "closed";
  const challenge = Date.now() + "." + randomBytes(16).toString("hex");
  const signature = sign(null, checkMessage(port, challenge, closed), key).toString("base64url");
  const receipt = checkReceipt(challenge, generation, routed);
  const signal = AbortSignal.timeout(8000);
  return new Promise<boolean>(resolve => {
    const req = get({
      host: "127.0.0.1", port, agent: false, signal, path: "/api/version",
      headers: { host: "estio.co", connection: "close", "cache-control": "no-store",
        [checkHeader]: (closed ? "closed." : "") + challenge + "." + signature },
    }, reply => {
      reply.on("error", () => resolve(false));
      const reject = () => { resolve(false); reply.destroy(); };
      if (reply.statusCode !== 200 || reply.headers[receiptHeader] !== receipt ||
          !reply.headers["cache-control"]?.split(",").some(value => value.trim() === "no-store") ||
          reply.headers["set-cookie"] || reply.headers.location) return reject();
      let body = "";
      reply.setEncoding("utf8");
      reply.on("data", chunk => {
        if (body.length + chunk.length > 512) return reject();
        body += chunk;
      });
      reply.on("end", () => {
        try {
          const { buildId, checkedAt } = JSON.parse(body);
          resolve(reply.complete && !signal.aborted && recentCheck(challenge, Date.now()) &&
            buildId === routed.buildId && new Date(checkedAt).toISOString() === checkedAt &&
            Date.parse(checkedAt) >= Number(challenge.slice(0, 13)) && Date.parse(checkedAt) <= Date.now() &&
            JSON.stringify({buildId,checkedAt}) === body);
        } catch { resolve(false); }
      });
    });
    req.on("error", () => resolve(false));
    req.on("upgrade", (_res, socket) => { socket.destroy(); resolve(false); });
  });
}
