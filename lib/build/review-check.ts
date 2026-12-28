import "server-only";
import { isReviewLoopback } from "../auth/review-loopback";
import { AsyncLocalStorage } from "node:async_hooks";
import type { KeyObject } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { closedReviewCheckOnly, ownerReviewEnabled } from "../auth/dearbuild-review-http";
import { checkHeader, checkReceipt, recentCheck, verifyCheck, type WebPort } from "../auth/review-check";
import { readLocalReleaseEvidence } from "./release-evidence";
import type { Publication } from "./release-publication";
import { checkReviewAdmissionClosed, reviewDatabase } from "./review-database";
import { readReviewPublication } from "./review-publication-admission";

type Pending = { challenge: string; closed: boolean; valid: (p: Publication) => boolean; used: boolean };
const name = Symbol.for("estio.review.check.v1");
const shared = globalThis as typeof globalThis & { [name]?: AsyncLocalStorage<Pending | null> };
const local = shared[name] ??= new AsyncLocalStorage<Pending | null>();

// Validate the original loopback request before Next adds forwarded fields.
// No proxy, cookie, request body or extra header belongs in the check.
export function checkObserver(key: KeyObject, loaded: (p: Publication, port: WebPort) => boolean) {
  const seen = new Map<string, number>();
  return (req: IncomingMessage, res: ServerResponse) => {
    local.enterWith(null);
    if (req.url !== "/api/version" || req.method !== "GET") return;
    try {
      const { socket, rawHeaders } = req;
      const port = socket.localPort;
      if (res.req !== req || !isReviewLoopback(socket) ||
          (port !== 3001 && port !== 3002) || rawHeaders.length !== 8) return;
      const fields = new Map<string, string>();
      for (let i=0; i<rawHeaders.length; i+=2) fields.set(rawHeaders[i].toLowerCase(), rawHeaders[i+1]);
      if (fields.get("host") !== "estio.co" || fields.get("connection") !== "close" ||
          fields.get("cache-control") !== "no-store" || !fields.has(checkHeader)) return;
      const now = Date.now();
      const token = fields.get(checkHeader)!;
      const closed = token.startsWith("closed.");
      if (!ownerReviewEnabled() && !(closed && closedReviewCheckOnly())) return;
      const challenge = verifyCheck(key, port, closed ? token.slice(7) : token, now, closed);
      if (!challenge) return;
      for (const [id, expires] of seen) if (now > expires) seen.delete(id);
      if (seen.has(challenge) || seen.size >= 128) return;
      seen.set(challenge, now + 10000);
      delete req.headers[checkHeader];
      const index = rawHeaders.findIndex((v,i) => !(i%2) && v.toLowerCase() === checkHeader);
      rawHeaders.splice(index, 2);
      local.enterWith({ challenge, closed, used: false, valid: p => loaded(p, port) &&
        !req.aborted && !socket.destroyed && res.socket === socket && !res.headersSent });
    } catch { /* Ordinary version responses remain available. */ }
  };
}

export async function reviewCheckReceipt(buildId: string | null) {
  const check = local.getStore();
  if (!check || check.used || !buildId) return;
  check.used = true;
  try {
    const serving = async () => {
      const evidence = await readLocalReleaseEvidence();
      return evidence.status === "local-match" ? evidence.current : null;
    };
    if (check.closed) {
      // Only a successful query can report a closed gate. A missing grant,
      // connection failure or stale artifact cannot produce a receipt.
      if (!await checkReviewAdmissionClosed()) return;
      const current = await serving();
      if (current && current.buildId === buildId && check.valid(current) &&
          (ownerReviewEnabled() || closedReviewCheckOnly()) && recentCheck(check.challenge, Date.now()))
        return checkReceipt(check.challenge, "closed", current);
      return;
    }
    const [row] = await reviewDatabase().$queryRaw<{ ready: boolean }[]>`SELECT review_access.ready() AS ready`;
    if (row?.ready !== true) return;
    const gate = await readReviewPublication(serving);
    if (gate && gate.serving.buildId === buildId && check.valid(gate.serving) &&
        ownerReviewEnabled() && recentCheck(check.challenge, Date.now()))
      return checkReceipt(check.challenge, gate.generation, gate.serving);
  } catch { /* No grant or stale evidence withholds the receipt. */ }
}
