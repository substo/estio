import {workReleaseHeader} from "@/lib/build/work-release";
import { deploymentHeader } from "@/lib/build/deployment-queue";
import { recordDeploymentReport } from "@/lib/build/deployment-report";
import {rootHeader} from "@/lib/build/thread-identity";
import {digest,readerHeader} from "@/lib/build/context-api";
import {rootSettlementHeader,syncHeader} from "@/lib/build/thread-sync";
import { backgroundHeader, trackingHeader } from "@/lib/build/tracked-threads";
import { reopenHeader, settlementDetailHeader, taskAccess, taskAccessHeader } from "@/lib/build/owner-chat-api";
import { getRuntimeBuildId } from "@/lib/runtime/build-id";
import { relayHttpRequest, preflightResult } from "@/lib/build/owner-chat-protocol";
import { ChatConflict, chatPolicy, relayAllowed, relayChat, inspectRelay } from "@/lib/build/owner-chat-store";
import { readOwnerRequest } from "@/lib/build/owner-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number) => Response.json({ error: "Relay unavailable" }, { status, headers });

export async function POST(request: Request) {
  const config = chatPolicy();
  if (!config || !relayAllowed(request, config)) return fail(404);
  try {
    const input = await readOwnerRequest(request, relayHttpRequest, "authenticated-relay").catch(() => null);
    if (!input) return fail(400);
    const access = taskAccess.optional().safeParse(request.headers.get(taskAccessHeader) ?? undefined);
    if (!access.success || (access.data && input.action !== "poll" && input.action !== "release" && input.action !== "check-model")) return fail(400);
    const reader=request.headers.get(readerHeader);
    if(reader!==null && (input.action!=="poll" || access.data!=="full-access" || !digest.safeParse(reader).success)) return fail(400);
    if (input.action === "preflight") {
      const result = await inspectRelay(input, config);
      return Response.json(preflightResult.parse({ ...result, buildId: await getRuntimeBuildId() }), { headers });
    }
    if (input.action === "settle-result" && input.settled && input.hold) return fail(400);
    const settlement=request.headers.get(rootSettlementHeader);
    const result = await relayChat(input, config, access.data, request.headers.get(trackingHeader)==="v1",request.headers.get(syncHeader)==="v1",request.headers.get("x-dearbuild-analysis")==="v1",request.headers.get("x-dearbuild-backfill")==="v1",reader??undefined,request.headers.get(rootHeader)==="v1",settlement==="v2"?"v2":settlement==="v1",request.headers.get("x-dearbuild-coverage")==="v1",request.headers.get(backgroundHeader)==="v1",request.headers.get(workReleaseHeader)==="v1");
    if (input.action === "poll" || input.action === "heartbeat") {
      // Loss of queue visibility must never cause a chat reservation to be retried.
      await recordDeploymentReport(request.headers.get(deploymentHeader)).catch(() => {});
    }
    return Response.json(result, {
      headers: input.action === "settle-next" ? {...headers,[settlementDetailHeader]:"v1"} :
        input.action==="poll" ? {...headers,[reopenHeader]:"v1"} : headers,
    });
  } catch (error) {
    return fail(error instanceof ChatConflict ? 409 : 503);
  }
}
