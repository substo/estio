import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { deviceOperations, readDeviceCommand, type DeviceOperation } from "@/lib/studio/devices-policy";
import { executeStudioDeviceCommand } from "@/lib/studio/devices";
import { CONVERSATION_RESULT_BYTES } from "@/lib/studio/knowledge-conversations-policy";
import { deviceError, deviceJson, readDeviceJson } from "@/lib/studio/devices-http";
import { VIDEO_FRAME_RESERVE_BYTES } from "@/lib/studio/video-transcription-policy";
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
    return deviceJson({ ok: true, data: await executeStudioDeviceCommand(token, brand, operation as DeviceOperation, body) });
  } catch (error) { return deviceError(error); }
}
