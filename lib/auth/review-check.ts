import { verify, type KeyObject } from "node:crypto";
import { digest } from "./review-wire";
import type { Publication } from "../build/release-publication";

// A check never carries a launch, a session or any browser credentials.
// It cannot be used as an ingress proof or an instruction to open admission.
export const checkHeader = "x-estio-review-check";
export const receiptHeader = "x-estio-review-ready";
export type WebPort = 3001 | 3002;

export function checkMessage(port: WebPort, challenge: string, closed = false) {
  return Buffer.from(`estio.library.${closed ? "closed" : "check"}.v1\0GET /api/version\0${port}\0${challenge}`, "ascii");
}

export function recentCheck(challenge: string, now: number) {
  if (!/^[1-9][0-9]{12}\.[a-f0-9]{32}$/.test(challenge)) return false;
  const age = now - Number(challenge.slice(0, 13));
  return age >= 0 && age <= 10000;
}

export function verifyCheck(key: KeyObject, port: WebPort, token: string, now: number, closed = false) {
  const challenge = token.slice(0, 46);
  if (!recentCheck(challenge, now) || token[46] !== "." || token.length !== 133) return;
  const signature = Buffer.from(token.slice(47), "base64url");
  if (signature.length === 64 && signature.toString("base64url") === token.slice(47) &&
      verify(null, checkMessage(port, challenge, closed), key, signature)) return challenge;
}

// Compare independently observed data. The response exposes no generation,
// publication record, key material or caller identity.
export function checkReceipt(challenge: string, generation: string, p: Publication) {
  return digest(JSON.stringify(["estio.library.ready.v1", challenge, generation,
    p.revision, p.buildId, p.slot, p.fingerprint, p.at]));
}
