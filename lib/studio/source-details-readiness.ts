import { automationPolicyPending, automationPolicyPendingMessage, reportedAutomationHold } from "./automation-policy";
import { deviceBackgroundWait, deviceOnline, deviceProcessingBlock } from "./devices-policy";
import type { SourceDetailsMode } from "./source-details-policy";

export type SourceDetailsMac = {
  seenAt: string | null;
  paused: boolean;
  processingEnabled: boolean;
  allowedKinds: string[];
  report: Record<string, unknown> | null;
};

export function sourceDetailsMacWait(mac: SourceDetailsMac | null, mode: SourceDetailsMode, now = Date.now()) {
  const report = mac?.report ?? {};
  if (!mac || !deviceOnline(mac.seenAt, report, now)) return "Your Mac is offline. Open the Studio companion to continue.";
  if (mac.paused || !mac.processingEnabled) return "Mac processing is paused or off. Check Devices to continue.";
  if (!mac.allowedKinds.includes("studio.source_details") || !Array.isArray(report.handlers) ||
      !report.handlers.includes("studio.source_details") || (mode === "comments" && report.sourceCommentsVersion !== 1)) {
    return "Check the Mac permissions in Devices and update the Studio companion.";
  }
  if (report.sourceDetailsReady !== true) return "The Mac needs Chrome and yt-dlp to continue.";
  const processingBlock = deviceProcessingBlock(report);
  if (processingBlock) return processingBlock;
  if (automationPolicyPending(report.automation)) return automationPolicyPendingMessage;
  if (!deviceBackgroundWait(report)) return null;
  if (report.knowledgeBackgroundWait === "memory_pressure") return "Waiting for memory to become available on your Mac.";
  return "Waiting for your Mac’s resources to become available.";
}

export function sourceDetailsAutomationHold(mac: SourceDetailsMac | null, mode: SourceDetailsMode, now = Date.now(), background = false) {
  if (!mac || !deviceOnline(mac.seenAt, mac.report ?? {}, now)) return null;
  return reportedAutomationHold(mac.report?.automation, background ? "background" : mode === "comments" ? "comments" : "media", now);
}
