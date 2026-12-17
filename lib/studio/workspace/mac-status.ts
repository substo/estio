import { DEVICE_ONLINE_SECONDS, deviceOnline, deviceProcessingBlock } from "../devices-policy";
import { nativeSubscriptionReady, reportedSubscriptionLimit } from "../subscription-readiness";

export type MacTone = "ok" | "warn" | "off";
export interface MacStatus {
  tone: MacTone;
  label: string;
  detail: string;
  text: string;
  validForMs: number;
}

export interface MacStatusInput {
  seen_at: string | null;
  processing_enabled: boolean;
  paused: boolean;
  allowed_kinds: string[];
  report: Record<string, unknown> & {
    videoAssembly?: { ready?: unknown; missing?: unknown };
    claude?: Parameters<typeof nativeSubscriptionReady>[1];
    capacity?: { claude?: unknown };
  };
  text_enabled: boolean | null;
  setup_applied: boolean;
}

// These are the only names discoverAssemblyTools emits. Never display arbitrary device text.
const tools = ["substo", "ffprobe", "Claude sign-in"];
const lifetime = DEVICE_ONLINE_SECONDS * 1000;

/** Video assembly and the Text work switch are independent. Neither establishes a route for Ask AI. */
export function describeMac(mac: MacStatusInput | null, now = Date.now()): MacStatus {
  if (!mac) return {
    tone: "off", label: "No Mac paired", detail: "Pair your Mac in Devices to make videos.",
    text: "Text options depend on the task and your AI settings.", validForMs: lifetime,
  };
  const report = mac.report ?? {};
  const online = deviceOnline(mac.seen_at, report, now);
  const validForMs = online ? Date.parse(mac.seen_at!) + lifetime - now : lifetime;
  const handlers = Array.isArray(report.handlers) ? report.handlers : [];
  const supports = (kind: string) => mac.allowed_kinds.includes(kind) && handlers.includes(kind);
  const text = !mac.setup_applied || typeof mac.text_enabled !== "boolean" ? "Check Text work in Devices. Setup is unconfirmed."
    : !mac.text_enabled ? "Text work is off for this Mac in Devices."
    : !supports("studio.text_run") ? "Check Text work permissions and update the companion."
    : "Text work is on in Setup. Each task checks provider availability separately.";
  const status = (tone: MacTone, label: string, detail: string): MacStatus => ({ tone, label, detail, text, validForMs });
  if (!mac.processing_enabled) return status("off", "Mac processing off", "Turn on processing in Devices.");
  if (mac.paused) return status("warn", "Mac paused", "Resume processing in Devices.");
  if (!online) return status("warn", "Mac offline", "Open the companion on your Mac, then recheck.");
  const block = deviceProcessingBlock(report);
  if (block) return status("warn", "Mac on hold", block);
  if (!mac.allowed_kinds.includes("studio.video_assemble")) return status("warn", "Mac video disabled", "Check video processing permissions in Devices.");
  if (!supports("studio.video_assemble")) return status("warn", "Mac update needed", "Update and restart the companion for video assembly.");
  const video = report.videoAssembly;
  const missing = video?.missing;
  if (Array.isArray(missing) && missing.length) {
    const names = tools.filter(tool => missing.includes(tool));
    if (names.length) return status("warn", "Mac video setup", `Video needs ${names.join(", ")}. Install the tools or sign in, then recheck.`);
  }
  if (video?.ready !== true || !Array.isArray(missing) || missing.length) {
    return status("warn", "Mac video unconfirmed", "Check video tools in Devices and restart the companion.");
  }
  if (!nativeSubscriptionReady("claude", report.claude)) return status("warn", "Mac video sign-in", "Sign in to Claude on your Mac for video assembly.");
  if (report.capacity?.claude !== true || reportedSubscriptionLimit(report, "claude", now)) {
    return status("warn", "Mac video on hold", "Check Claude availability in Devices, then recheck.");
  }
  return status("ok", "Mac video ready", "Your Mac reports its video assembly tools are ready. Each project checks its own media and options.");
}
