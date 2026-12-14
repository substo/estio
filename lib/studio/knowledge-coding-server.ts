import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { codingGrantRedaction, codingGrantToken, codingReaderRequest } from "./knowledge-coding-contract";
import { studioDb } from "./studio-db";

type App = "estio" | "substo";
export type CodingGrant = { id: string; expiresAt: string; revokedAt: string | null };
export type CodingGrantCommand = "get" | "issue" | "rotate" | "revoke";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export async function manageCodingGrant(scope: { app: App; locationId: string; userId: string }, subjectId: string,
  action: CodingGrantCommand, expected: string | null = null) {
  const token = action === "issue" || action === "rotate" ? `estio_kr_${randomBytes(32).toString("hex")}` : null;
  const grant = await studioDb.call<CodingGrant | null>("studio_manage_knowledge_coding_grant", {
    p_location: scope.locationId, p_app: scope.app, p_user: scope.userId, p_subject: subjectId,
    p_action: action, p_expected: expected, p_hash: token ? digest(token) : null,
  });
  return { grant, token: grant ? token : null };
}

async function readRequest(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  let length = 0;
  let body = "";
  const decode = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decode.decode());
      length += value.byteLength;
      if (length > 4096) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      body += decode.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body).replace(codingGrantRedaction, "[redacted]"), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
    },
  });
}

export async function handleKnowledgeCodingRead(request: Request, app: App) {
  const token = /^Bearer ([^ ]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token || !codingGrantToken.test(token)) return reply(401, { error: "Grant unavailable." });
  const parsed = codingReaderRequest.safeParse(await readRequest(request));
  if (!parsed.success) return reply(400, { error: "Invalid reader request." });
  try {
    const result = await studioDb.call<{ outcome: "ok"; data: unknown } | { outcome: "denied" | "unavailable" }>(
      "studio_read_knowledge_coding_grant", {
        p_app: app, p_hash: digest(token), p_tool: parsed.data.tool, p_input: parsed.data.input,
      });
    if (result.outcome === "ok") return reply(200, result.data);
    if (result.outcome === "denied") return reply(401, { error: "Grant unavailable." });
    return reply(404, { error: "Knowledge unavailable." });
  } catch {
    return reply(503, { error: "Knowledge reader unavailable." });
  }
}
