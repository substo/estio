import assert from "node:assert/strict";
import { ownerBriefingPreview, type OwnerBriefingPreviewRequest } from "../briefing-preview-api";
import type { BriefingSearchQuery } from "../briefing-search";

export async function previewResponse(input: BriefingSearchQuery, status: 200 | 403 | 409 | 503) {
  const { POST } = await import("../../../app/api/build/product-memory/route");
  const response = await POST(new Request("https://estio.co/api/build/product-memory", {
    method: "POST", headers: { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" },
    body: JSON.stringify({ action: "preview", ...input } satisfies OwnerBriefingPreviewRequest),
  }));
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const data: unknown = await response.json();
  assert.doesNotMatch(JSON.stringify(data), /private-|projectId|promptBlock|playbook|actorId|threadId|checkpoint|sourceRefs|submissionId|profileId|talkId|clerk|eventId|aliases|priorKeys|I added the same URL/i);
  if (status !== 200) assert.deepEqual(data, { error: {
    403: "Forbidden", 409: "Product memory conflict", 503: "Product memory unavailable",
  }[status] });
  return data;
}

export async function preview(input: BriefingSearchQuery) {
  return ownerBriefingPreview.parse(await previewResponse(input, 200));
}

// Compare the wire result against the actual escaped evidence line. The only
// differences are the server-selected project and the browser's limit metadata.
export async function checkPreview(input: BriefingSearchQuery) {
  const { readAgentBriefing } = await import("../agent-briefing");
  const result = await readAgentBriefing(input);
  assert.ok("promptBlock" in result);
  const expected = JSON.parse(result.promptBlock.split("\n").at(-2)!, (key, value) =>
    key === "projectId" ? undefined : value);
  const wire = await previewResponse(input, 200);
  assert.deepEqual(wire, { ...expected, limits: { questionCodeUnits: 512, evidenceBytes: 8192 } });
  assert.deepEqual(ownerBriefingPreview.parse(wire), wire);
  return result;
}
