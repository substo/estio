import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { ownerOverview, type OwnerOverviewRequest } from "../product-overview-api";

// Install after buildTestAdmin supplies the in-process request context.
export async function overviewFixture(t: TestContext) {
  const { POST } = await import("../../../app/api/build/product-memory/route");
  const saved = process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
  t.after(() => {
    if (saved === undefined) delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
    else process.env.DEARBUILD_OWNER_MEMORY_ENABLED = saved;
  });

  type Target = OwnerOverviewRequest["target"];
  async function response(target: Target, status: 200 | 403 | 409 | 503) {
    const result = await POST(new Request("https://estio.co/api/build/product-memory", {
      method: "POST", headers: { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" },
      body: JSON.stringify({ action: "overview", target } satisfies OwnerOverviewRequest),
    }));
    assert.equal(result.status, status);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    const data: unknown = await result.json();
    if (status !== 200) assert.deepEqual(data, { error: {
      403: "Forbidden", 409: "Product memory conflict", 503: "Product memory unavailable",
    }[status] });
    const text = JSON.stringify(data);
    assert.doesNotMatch(text, /private-|transcript|actorId|threadId|checkpoint|worktree|"approval":|sourceRefs|submissionId|profileId|talkId|clerk|eventId/i);
    assert.doesNotMatch(text, /projectId|prompt|secret-token|original feedback|I added the same URL|Substo feedback|One shared note/i);
    return data;
  }
  return {
    response,
    read: async (target: Target) => ownerOverview.parse(await response(target, 200)),
  };
}
