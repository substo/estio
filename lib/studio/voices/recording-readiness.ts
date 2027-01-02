import { deviceBackgroundWait, deviceProcessingBlock } from "../devices-policy";

export interface RecordingDevice {
  enabled: boolean;
  subscription: boolean;
  preview?: boolean;
  tools: { ready?: boolean; recordings?: number; enhance?: number; reuse?: number } | null;
  conditions: Record<string, unknown>;
}

// A cold start under load can defer discovery of the editing tools even with RE-USE installed.
// Never turn an installation or a text-only pairing into permission to assemble a video.
export function recordingReadiness(devices: RecordingDevice[]) {
  const editors = devices.filter(d => !d.subscription && d.tools?.recordings === 1);
  const ready = editors.filter(d => d.enabled && d.tools?.ready === true);
  const installed = editors.filter(d => d.tools?.reuse === 1);
  const restoring = ready.filter(d => d.tools?.reuse === 1);
  const candidate = restoring[0] ?? installed.find(d => d.enabled) ?? installed[0] ?? ready[0]
    ?? editors.find(d => d.enabled) ?? editors[0];
  const state = { ready: ready.length > 0, installed: installed.length > 0, canRestore: restoring.length > 0 };
  if (!candidate) {
    const message = devices.length && devices.every(d => d.subscription)
      ? "This Location has a subscription-only connection. Video editing needs a primary Mac connection."
      : "No compatible Mac is ready. Check processing and video tools on your paired Mac.";
    return { ...state, message };
  }
  if (!candidate.enabled) return { ...state, message: "Enable video processing on your paired Mac." };
  const block = deviceProcessingBlock(candidate.conditions);
  if (block) return { ...state, message: block };
  if (deviceBackgroundWait(candidate.conditions)) {
    const reason = candidate.conditions.knowledgeBackgroundWait;
    const message = reason === "memory_pressure" ? "The Mac is waiting for more free memory."
      : reason === "cpu_pressure" ? "The Mac is waiting for CPU load to drop." : "The Mac is checking available resources.";
    return { ...state, message };
  }
  return { ...state, message: !candidate.tools?.ready ? "Check the video tools and Claude sign-in on your Mac." : undefined };
}
