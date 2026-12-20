// One request per fresh process. Only this fixture's synthetic signing keys,
// simulated identity, release and normal request body cross the restart.
import { readFileSync } from "node:fs";
import { createSecretKey } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { associationUrl } from "../auth/association-request";
import { reviewReads } from "./review-guidance-admission.test.fixture";

async function main() {
  const { dir, body, original, proof, release, sessionId, discard } = JSON.parse(readFileSync(0, "utf8"));
  if (process.env.NODE_ENV !== "test" || !/^\/tmp\/dearbuild-test-[a-zA-Z0-9]+$/.test(dir)) throw new Error();
  const url = (role: string) => `postgresql://${role}@127.0.0.1:55439/postgres?host=${encodeURIComponent(dir)}`;
  process.env.DATABASE_URL = process.env.DIRECT_URL = url("estio_guidance_review");
  process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
  process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production";
  const request = new Request(associationUrl, { method: "POST", body: JSON.stringify(body), headers: {
    host: "estio.co", origin: "https://estio.co", "sec-fetch-site": "same-origin", "content-type": "application/json",
    "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  } });
  const mock = (name: string, exports: object) => { require.cache[require.resolve(name)] = { exports } as NodeModule; };
  mock("server-only", {});
  mock("next/headers", { headers: async () => request.headers });
  mock("@clerk/nextjs/server", { auth: async () => ({
    userId: "clerk", sessionId, actor: null, isAuthenticated: true, sessionStatus: "active", tokenType: "session_token",
  }) });
  const { libraryGuidanceOwnerReview } = await import("./review-guidance-owner");
  const { default: client } = await import("../db");
  const proofClient = new PrismaClient({ datasourceUrl: url("estio_guidance_proof") });
  const keys = (id: string, data: string) => ({ active: { id, key: createSecretKey(Buffer.from(data, "hex")) }, verifyOnly: [] });
  try {
    const result = await libraryGuidanceOwnerReview(request, { client, proofClient, ...reviewReads,
      originals: keys("original-1", original), proofs: keys("proof-1", proof), readRelease: async () => release });
    if (!discard) process.stdout.write(JSON.stringify(result));
  } finally {
    await Promise.all([client.$disconnect(), proofClient.$disconnect()]);
  }
}
main().catch(() => { process.exitCode = 1; });
