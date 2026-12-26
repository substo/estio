import type { APIResponse, Request } from "playwright";

// Inspect one already completed test POST. Never replay it, forward cookies or
// copy arbitrary traffic into the private observation stream.
export async function libraryBrowserStep(
  expected: { edition: "estio" | "substo"; location: string; videoId: string; buildId: string },
  request: Request,
  reply: Pick<APIResponse, "status" | "headers" | "text" | "url">,
) {
  const invalid = () => new Error("Discard this Library observation.");
  const origin = expected.edition === "estio" ? "https://estio.co" : "https://substo.com";
  const url = origin + "/api/studio/library/import";
  const headers = reply.headers();
  if (request.method() !== "POST" || request.url() !== url || request.redirectedFrom() ||
      await request.headerValue("origin") !== origin ||
      await request.headerValue("x-studio-tenant") !== expected.location ||
      reply.url() !== url || reply.status() !== 200 || !expected.buildId || headers["x-estio-build-id"] !== expected.buildId ||
      headers["cache-control"] !== "no-store") throw invalid();
  const bytes = request.postDataBuffer();
  if (!bytes || bytes.length > 1024) throw invalid();
  const body = bytes.toString("utf8");
  let command, result;
  try {
    command = JSON.parse(body);
    result = JSON.parse(await reply.text());
  } catch { throw invalid(); }
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (!/^[\w-]{11}$/.test(expected.videoId) ||
      !["https://youtu.be/", "https://www.youtube.com/watch?v="].some(prefix => command?.input === prefix + expected.videoId) ||
      typeof command.idempotencyKey !== "string" || !uuid.test(command.idempotencyKey) ||
      typeof result?.recordId !== "string" || !uuid.test(result.recordId) || result.error) throw invalid();
  // Only the plain Add source form is eligible. Reject extra or repeated fields.
  const plain = JSON.stringify({input:command.input, transcribe:true, idempotencyKey:command.idempotencyKey});
  if (!bytes.equals(Buffer.from(plain))) throw invalid();
  return {method:"POST", origin, url, tenant:expected.location, body, status:reply.status(),
    build_id:headers["x-estio-build-id"], returned_id:result.recordId as string};
}
