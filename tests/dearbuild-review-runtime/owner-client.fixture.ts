import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { request } from "node:https";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { origin } from "../../lib/build/review-authority.test.fixture";
import { proxy, type build, type Slot } from "./runtime.fixture";

export function privateRuntime() {
  const bin = process.env.DEARBUILD_TEST_PG_BIN;
  assert.ok(bin && process.env.NODE_ENV === "test" && process.env.REVIEW_TRANSPORT === "caddy");
  assert.match(process.cwd(), /^\/(private\/)?tmp\/dearbuild-suite\.[^/]+$/);
  for (const path of ["node_modules/prisma", "node_modules/@prisma/client", "node_modules/.prisma/client"]) {
    assert.equal(realpathSync(path), join(process.cwd(), path));
  }
  return bin;
}

export type Headers = Record<string, string | string[]>;

export async function client(t: TestContext, fixture: ReturnType<typeof build>, slot: Slot, before = false) {
  const tls = await proxy(t, fixture, slot, before ? "before-guidance" : "candidate");
  return (path: string, input: object | string, patch: Headers = {}, method = "POST", servername = "estio.co") => {
    const bytes = method === "GET" ? "" : typeof input === "string" ? input : JSON.stringify(input);
    const headers = { host: "estio.co", origin, "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin",
      "sec-fetch-dest": "empty", "content-type": "application/json", "content-length": String(Buffer.byteLength(bytes)), ...patch };
    return new Promise<{ status: number; body: string; cache?: string; headers: IncomingHttpHeaders }>((resolve, reject) => {
      const req = request({ ...tls, host: "127.0.0.1", servername, agent: false, method, path, headers }, res => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", chunk => { body += chunk; });
        res.on("error", reject);
        res.on("end", () => resolve({ status: res.statusCode!, body, cache: res.headers["cache-control"], headers: res.headers }));
      });
      req.on("error", reject);
      req.setTimeout(8000, () => req.destroy(new Error("Fixture timeout")));
      req.end(bytes);
    });
  };
}
