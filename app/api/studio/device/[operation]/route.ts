import { after } from "next/server";
import { deliverImportNotifications } from "@/lib/studio/import-notifications";
import { publishHostedClaimWake } from "@/lib/studio/worker/claim-wake";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { deviceOperations, readDeviceCommand, type DeviceOperation } from "@/lib/studio/devices-policy";
import { executeStudioDeviceCommand, hashStudioDeviceToken } from "@/lib/studio/devices";
import { studioDb } from "@/lib/studio/studio-db";
import { CONVERSATION_RESULT_BYTES } from "@/lib/studio/knowledge-conversations-policy";
import { deviceError, deviceJson, readDeviceJson } from "@/lib/studio/devices-http";
import { VIDEO_FRAME_RESERVE_BYTES } from "@/lib/studio/video-transcription-policy";
import { ownerVideoWakeSignal, waitForOwnerVideo } from "@/lib/studio/owner-video-wake";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, { params }: { params: Promise<{ operation: string }> }) {
  try {
    const { operation } = await params;
    if (!deviceOperations.includes(operation as DeviceOperation)) return deviceJson({ ok: false, error: "Not found." }, 404);
    const brand = resolveHostBrand(request.headers.get("host"), getHostBrandConfig());
    const token = request.headers.get("authorization")?.match(/^Bearer (studio_device_[A-Za-z0-9_-]{43})$/)?.[1];
    if (!token || brand === "tenant") return deviceJson({ ok: false, error: "Device authentication required." }, 401);
    const body = readDeviceCommand(operation as DeviceOperation, await readDeviceJson(request, operation === "video_frames_reserve" ? VIDEO_FRAME_RESERVE_BYTES : operation === "source_details_batch" ? 60_000 : operation === "knowledge_agent_tool" ? 28_000 : operation === "complete" ? CONVERSATION_RESULT_BYTES + 5_000 : undefined));
    const claim = () => executeStudioDeviceCommand(token, brand, operation as DeviceOperation, body);
    const wake = operation === "claim" && body.videoReady === true && body.waitForOwnerVideo === true ? ownerVideoWakeSignal(brand) : null;
    const data = await claim();
    if (operation === "complete" && data === true && body.result && typeof body.result === "object"
      && "outcome" in body.result && body.result.outcome === "transcribed") after(publishHostedClaimWake);
    if (operation === "heartbeat") after(async () => {
      const identity = await studioDb.call<{ locationId: string } | null>("studio_device_identity", {
        p_token_hash: hashStudioDeviceToken(token), p_app: brand,
      });
      if (!identity) return;
      await studioDb.call("studio_import_knowledge_nudge", { p_location: identity.locationId });
      await deliverImportNotifications({ locationId: identity.locationId });
    });
    if (typeof body.jobId === "string" && (operation === "complete" || operation === "fail" || operation === "video_transcript_saved")) {
      const jobId = body.jobId;
      after(() => deliverImportNotifications({ jobId }));
    }
    if (wake && Array.isArray(data) && data.length === 0 && await waitForOwnerVideo(wake, request.signal)) {
      return deviceJson({ ok: true, data: await claim() });
    }
    return deviceJson({ ok: true, data });
  } catch (error) { return deviceError(error); }
}
