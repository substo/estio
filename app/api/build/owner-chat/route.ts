import {workReleaseHeader} from "@/lib/build/work-release";
import {rootHeader} from "@/lib/build/thread-identity";
import { z } from "zod";
import {contextAction} from "@/lib/build/context-api";
import {manageContext} from "@/lib/build/context-store";
import {syncRequest} from "@/lib/build/thread-sync";
import {taskRecallHeader} from "@/lib/build/thread-recall";
import {importCheckHeader} from "@/lib/build/isolated-import";
import { trackingRequest } from "@/lib/build/tracked-threads";
import { chatRequest, releaseReadHeader } from "@/lib/build/owner-chat-api";
import { ChatConflict, OpenTaskConflict, chatPolicy, ownerChat, ownerTracking } from "@/lib/build/owner-chat-store";
import { readOwnerRequest } from "@/lib/build/owner-request";
import { BuildForbidden, withOwnerLookup } from "@/lib/build/project-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number) => Response.json({ error: "Ask AI unavailable" }, { status, headers });

export async function POST(request: Request) {
  const config = chatPolicy();
  if (!config) return fail(404);
  try {
    return await withOwnerLookup(request, "POST", async (actor, check) => {
      const input = await readOwnerRequest(request, z.union([chatRequest,trackingRequest,syncRequest,contextAction])).catch(() => null);
      if (!input) return fail(400);
      if (input.action==="project-context") return Response.json(await manageContext(input.command,actor,check),{headers});
      if (input.action==="threads") {
        const version=request.headers.get(rootHeader);
        if((input.command.kind==="launch-analysis" || input.command.kind==="settle-launch" || input.command.kind==="finish") && version!=="v2") return fail(400);
        const result=await ownerTracking({sync:input.command,work:version==="v2" && request.headers.get(workReleaseHeader)==="v1"},actor,check,config,false,false,false,version==="v1"||version==="v2");
        // Older Work clients validate strict sync responses.
        if(version!=="v2" && result && typeof result==="object" && "launchAnalysis" in result) {
          const {launchAnalysis,...legacy}=result;
          return Response.json(legacy,{headers});
        }
        return Response.json(result,{headers});
      }
      if (input.action==="tracked") {
        const recall=request.headers.get(taskRecallHeader);
        const current=recall==="v2" || recall==="v3";
        const version=current && request.headers.get(importCheckHeader);
        const importCheck=version==="v2" ? "v2" : version==="v1";
        const client=request.headers.get(rootHeader);
        const sectionVersion=request.headers.get("x-dearbuild-coverage");
        const coverage=sectionVersion==="v2"?"v2":sectionVersion==="v1";
        const background=coverage && client==="v2" && request.headers.get("x-dearbuild-background")==="v1";
        if(input.command.kind==="background" && !background) return fail(400);
        if((input.command.kind==="review" || input.command.kind==="coverage") && (!coverage || client!=="v2")) return fail(400);
        const result=await ownerTracking(input.command,actor,check,config,current?"v2":recall==="v1",importCheck,recall==="v3",client==="v1"||client==="v2",client==="v2",coverage,background);
        return Response.json(result,{headers});
      }
      const version = request.headers.get(releaseReadHeader);
      const releaseRead = version === "v1" || version === "v2" || version === "v3" ? version : undefined;
      return Response.json(await ownerChat(input, actor, check, config, releaseRead, request), { headers });
    });
  } catch (error) {
    if (error instanceof OpenTaskConflict) return Response.json(error.task, { status: 409, headers });
    return fail(error instanceof BuildForbidden ? 403 : error instanceof ChatConflict ? 409 : 503);
  }
}
