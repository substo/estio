import { PrismaClient } from "@prisma/client";
import { createSecretKey, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { POST as reviewOff } from "@/app/api/build/review-guidance/route";
import { POST as shareOff } from "@/app/api/build/review-guidance-share/route";
import { guidancePath, sharePath } from "@/lib/auth/host-routing-policy";
import { reviewReads } from "@/lib/build/review-guidance-admission.test.fixture";
import { guidanceHandler } from "@/lib/build/review-guidance-http";

// Only in the isolated Next build. A fresh process selects the fixture at startup.
// Neither request parameters nor the application exports can supply dependencies.
function configured(path: typeof guidancePath | typeof sharePath) {
  const dir = process.env.GUIDANCE_FIXTURE_SOCKET!;
  if (!/^\/tmp\/dearbuild-test-[a-zA-Z0-9]+$/.test(dir)) throw new Error("Missing disposable socket");
  const login = (role: string) => new PrismaClient({
    datasourceUrl: `postgresql://${role}@127.0.0.1:55439/postgres?host=${encodeURIComponent(dir)}`,
  });
  const originals = { active: { id: "original-1", key: createSecretKey(readFileSync("original.key")) }, verifyOnly: [] };
  const key = createSecretKey(randomBytes(32));
  return path === sharePath
    ? guidanceHandler(sharePath, { client: login("estio_guidance_share"), originals, key })
    : guidanceHandler(guidancePath, { client: login("estio_guidance_review"), proofClient: login("estio_guidance_proof"),
      ...reviewReads, originals, proofs: { active: { id: "proof-1", key }, verifyOnly: [] } });
}

function disabled(post: typeof reviewOff) {
  return async (request: Request) => {
    let accessed = request.bodyUsed;
    Object.defineProperty(request, "body", { configurable: true, get() {
      accessed = true;
      throw new Error("Disabled route accessed the body");
    } });
    try {
      const result = await post(request);
      if (accessed || request.bodyUsed) throw new Error("Disabled route consumed the body");
      return result;
    } finally {
      Reflect.deleteProperty(request, "body");
    }
  };
}

export const review = process.env.GUIDANCE_FIXTURE_SOCKET ? configured(guidancePath) : disabled(reviewOff);
export const share = process.env.GUIDANCE_FIXTURE_SOCKET ? configured(sharePath) : disabled(shareOff);
