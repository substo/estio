import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getStudioAccess } from "@/lib/studio/access";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { createStudioR2Store, readStudioR2Config } from "@/lib/studio/media-r2";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { studioDb } from "@/lib/studio/studio-db";
import { executeStudioUploadCommand } from "@/lib/studio/uploads";
import { boundedBytes } from "@/lib/studio/voices/isolation";
import { originVerified } from "@/lib/studio/voices/route-origin";
import { takeDuration } from "@/lib/studio/voices/takes";

const id = z.string().uuid();
const command = z.discriminatedUnion("action", [
  z.object({ action:z.literal("start"), recordId:id, sourceId:id, model:z.enum(["restore","level"]) }).strict(),
  z.object({ action:z.literal("poll"), recordId:id, jobId:id }).strict(),
  z.object({ action:z.literal("read"), recordId:id, uploadId:id }).strict(),
]);
const headers = { "Cache-Control":"private, no-store" };
const fail = (error:string, status:number) => Response.json({error}, {status,headers});

export const POST = withStudioRoute(async (request, {params}) => {
  const { locationId } = await studioRouteParams(params, request);
  if (!originVerified(request) || (await auth()).actor) return fail("Sign in as yourself.",403);
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Invalid request.",400);
  const input = parsed.data, { recordId } = input;
  const access = await getStudioAccess(locationId);
  if (!access || (input.action !== "read" && !canManageStudioAi(access))) return fail("Check your Studio access.",403);
  const config = readStudioR2Config();
  if (!config) return fail("Studio storage is unavailable.",503);
  const { userId } = access;
  if (input.action === "start") {
    const jobId = await studioDb.call<string>("studio_request_take_preview", {
      p_location_id:locationId, p_actor_app:access.app, p_clerk_user_id:userId,
      p_record:recordId, p_source:input.sourceId, p_mode:input.model, p_bucket:config.bucket,
    }).catch(() => null);
    return jobId ? Response.json({jobId},{headers}) : fail("Check your paired Mac and refresh Shoot to see available models.",409);
  }
  let uploadId:string;
  if (input.action === "poll") {
    const job = await studioDb.one<{status:string; output:string; expired:boolean}>(Prisma.sql`
      select status,payload->>'outputId' as output,case when status='queued' then created_at<now()-interval '10 minutes'
      else lease_expires_at<=now() end as expired from studio.studio_jobs
      where location_id=${locationId} and created_by_clerk_user_id=${userId} and kind='studio.voice_preview'
      and payload ? 'enhance' and payload->>'recordId'=${recordId} and id=${input.jobId}::uuid`);
    if (!job) return fail("This preview is unavailable.",404);
    if (!job.expired && ["queued","running"].includes(job.status)) return Response.json({status:job.status},{headers});
    if (job.status !== "succeeded") return fail("The Mac did not finish. Retry or use the original.",409);
    uploadId = job.output;
    const result = await executeStudioUploadCommand(locationId,{action:"recover",recordId,uploadId});
    if (result.status !== "uploaded") return fail("Could not verify the enhanced audio.",409);
  } else uploadId = input.uploadId;

  // Return the exact private WAV, including when reopening an earlier shot. No R2 browser CORS dependency.
  const row = await studioDb.one<{key:string; bytes:number}>(Prisma.sql`
    select u.object_key as key,u.byte_size as bytes from studio.studio_uploads u
    join studio.studio_records r on r.location_id=u.location_id and r.id=u.record_id
    where u.location_id=${locationId} and u.record_id=${recordId}::uuid and u.created_by_clerk_user_id=${userId}
    and u.id=${uploadId}::uuid and u.bucket_id=${config.bucket} and u.status='uploaded' and u.voice_take
    and u.deleted_at is null and r.deleted_at is null and not r.archived`);
  if (!row) return fail("This recording is unavailable.",404);
  try {
    const url = await createStudioR2Store(config).presignWorkerRead(row.key,60);
    const response = await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30_000)});
    if (!response.ok) throw Error();
    const wav = await boundedBytes(response.body);
    if (wav.length !== row.bytes) throw Error();
    takeDuration(wav);
    return new Response(new Uint8Array(wav),{headers:{...headers,"Content-Type":"audio/wav","X-Upload":uploadId}});
  } catch { return fail("Could not read the recorded audio.",502); }
});
