import { chatRelayRequest } from "@/lib/build/owner-chat-protocol";
import { ChatConflict, chatPolicy, relayAllowed, relayChat } from "@/lib/build/owner-chat-store";
import { readOwnerRequest } from "@/lib/build/owner-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number) => Response.json({ error: "Relay unavailable" }, { status, headers });

export async function POST(request: Request) {
  const config = chatPolicy();
  if (!config || !relayAllowed(request, config)) return fail(404);
  try {
    const input = await readOwnerRequest(request, chatRelayRequest).catch(() => null);
    if (!input) return fail(400);
    return Response.json(await relayChat(input, config), { headers });
  } catch (error) {
    return fail(error instanceof ChatConflict ? 409 : 503);
  }
}
