import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { request as http, type IncomingHttpHeaders } from "node:http";
import { request as https } from "node:https";
import { join } from "node:path";
import { cookiePrefix, launchHeader } from "../../lib/auth/dearbuild-review-http";
import { body, locationId, origin } from "../../lib/build/review-authority.test.fixture";
import { proxy, type build, type Slot, type Variant } from "./runtime.fixture";
import { setTimeout as wait } from "node:timers/promises";
import type { TestContext } from "node:test";

const review = "/api/build/review";
const library = "/studio/library";
export const selection = "active_location_id=" + locationId;
type Action = "begin" | "cancel" | "collect" | "render" | "issue" | "exchange" | "check" | "note" | "end";
type Reply = { status: number; headers: IncomingHttpHeaders; body: string };
export const direct = process.env.REVIEW_TRANSPORT === "listener";

export async function client(t: TestContext, fixture: ReturnType<typeof build>, slot: Slot,
  variant: Variant) {
  const tls = direct ? null : await proxy(t, fixture, slot, variant);
  const stages = join(fixture.cwd, "stages");
  return async (action: Action, status: number, bytes = body, patch: Record<string, string | string[]> = {}, path?: string) => {
    const render = action === "render";
    const plain = action === "begin" || action === "cancel" || action === "collect";
    const target = path ?? (render ? library : review);
    const headers: Record<string, string | string[]> = {
      host: "estio.co", origin, cookie: selection,
      referer: origin + (render || ["begin", "cancel", "issue"].includes(action) ? "/dearbuild" : library),
      "sec-fetch-site": "same-origin", "sec-fetch-mode": render ? "navigate" : "same-origin",
      "sec-fetch-dest": render ? "document" : "empty", "content-length": String(Buffer.byteLength(bytes)),
      "content-type": render ? "text/plain" : plain ? "text/plain;charset=UTF-8" : "application/json",
      ...(!render && { "x-dearbuild-review-action": action, "x-studio-tenant": locationId }), ...patch,
    };
    // Separate listener experiment. Caddy clients never supply these defaults.
    if (direct) {
      headers["x-forwarded-host"] = "estio.co";
      headers["x-forwarded-proto"] = "https";
      if ((target === review && variant !== "original") || (target === library && variant === "candidate")) {
        headers["x-forwarded-port"] = "443";
      }
    }
    writeFileSync(stages, "");
    const result = await new Promise<Reply>((resolve, reject) => {
      const options = { host: "127.0.0.1", method: "POST", path: target, agent: false as const, headers };
      const req = tls ? https({ ...options, ...tls, servername: "estio.co" }) : http({ ...options, port: slot });
      req.on("response", res => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", chunk => { body += chunk; });
        res.on("error", reject);
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
      });
      req.on("error", reject);
      req.setTimeout(8000, () => req.destroy(new Error("Fixture timeout")));
      req.end(bytes);
    });
    let trace = readFileSync(stages, "utf8").trim().split("\n");
    for (let i = 0; trace.at(-1) !== "done" && i < 100; i++) {
      await wait(5);
      trace = readFileSync(stages, "utf8").trim().split("\n");
    }
    assert.equal(trace.pop(), "done");
    assert.equal(result.status, status, action + " " + trace.join("/") + " returned " + result.status);
    assert.ok(result.headers["cache-control"] === "private, no-store");
    if (!render) assert.ok(result.headers["referrer-policy"] === "no-referrer");
    assert.ok(!result.headers.location);
    if (status !== 200) assert.ok(!result.body);
    if (status !== 204 || action !== "issue") assert.ok(!result.headers[launchHeader]);
    if (status !== 204 || !["issue", "exchange", "end"].includes(action)) assert.ok(!result.headers["set-cookie"]);
    return { ...result, trace };
  };
}

export function credential(reply: Reply, launch: string, kind: "g" | "s" | "clear") {
  const cookies = reply.headers["set-cookie"];
  assert.ok(cookies?.length === 1);
  const [pair, attributes] = cookies[0].split("; Path=");
  const age = kind === "g" ? 30 : kind === "s" ? 600 : 0;
  assert.ok(attributes === review + "; Max-Age=" + age + "; Secure; HttpOnly; SameSite=Strict");
  const prefix = cookiePrefix + launch + "=";
  assert.ok(pair.startsWith(prefix));
  const value = pair.slice(prefix.length);
  assert.ok(kind === "clear" ? !value : value.startsWith(kind + ".") && /^[gs]\.[a-f0-9]{64}$/.test(value));
  return { cookie: selection + "; " + pair, secret: value.slice(2) };
}
