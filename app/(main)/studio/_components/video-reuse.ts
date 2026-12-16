import { youtubeCitationHref } from "@/lib/studio/citation-navigation";
import { evidenceTime } from "@/lib/studio/knowledge-outline";
import type { VideoBriefFields } from "@/lib/studio/video-creation-context";
import type { VideoCitation } from "./video-takeaways-view";

export function resolveVideoRefs(refs: string[], citations: Record<string, VideoCitation>) {
  const unique = [...new Set(refs)];
  const resolved = unique.flatMap(ref => Object.hasOwn(citations, ref) ? [citations[ref]] : []);
  return {
    quotes: [...new Map(resolved.map(citation => [citation.number, citation])).values()],
    missing: resolved.length < unique.length,
  };
}

export function videoCreativeText(fields: VideoBriefFields) {
  return [
    ["My goal", fields.goal], ["Audience", fields.audience], ["Proposed direction", fields.direction],
    ["Tool and constraints", fields.constraints], ["Optional example", fields.example],
  ].flatMap(([label, value]) => value.trim() ? [`${label}: ${value.trim()}`] : []).join("\n");
}

export function videoQuoteText(citation: VideoCitation, videoId?: string) {
  const time = evidenceTime(citation.start, citation.end);
  const href = videoId && citation.start !== null
    ? youtubeCitationHref(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, citation.start) : null;
  const type = citation.type === "ocr" ? "on-screen text" : citation.type === "speech" ? "speech" : "saved text";
  return `[${citation.number}] ${type}${time ? ` · ${time}` : ""} “${citation.quote}”${href ? ` ${href}` : ""}`;
}
