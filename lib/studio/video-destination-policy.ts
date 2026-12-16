import { z } from "zod";
import { canonicalYoutubeVideo } from "./video-transcription-policy";
import { subjectTemplates } from "./knowledge-subject-templates";

const name = z.string().trim().min(1).max(120);
const template = z.custom<keyof typeof subjectTemplates>(value =>
  typeof value === "string" && Object.hasOwn(subjectTemplates, value));

export const videoDestinationChoice = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("existing"), id: z.string().uuid(), expectedPath: z.string().min(1).max(2048) }).strict(),
  z.object({ kind: z.literal("subject"), name, template }).strict(),
  z.object({ kind: z.literal("topic"), name, parentId: z.string().uuid(), expectedParentPath: z.string().min(1).max(2048) }).strict(),
]);

export const videoDestinationConfirmation = z.object({
  requestId: z.string().uuid(),
  choice: videoDestinationChoice,
  mode: z.enum(["ask", "auto"]),
}).strict();

export type VideoDestinationConfirmation = z.infer<typeof videoDestinationConfirmation>;
export type VideoDestination = { id: string; subjectId: string; path: string; name: string; mode: "ask" | "auto" };
export type VideoAllowance = { jobId: string; version: string | null; maxTokens: number; maxMs: number };

export type VideoDestinationLink = {
  id: string; confirmationId: string; subjectId: string; topicId: string; path: string; current: boolean; canUnlink: boolean;
  status: string | null; retryJobId?: string | null; wait: string | null; errorCode?: string | null; allowance?: VideoAllowance | null;
};

export function isLibraryVideo(url: string | null, payload: Record<string, unknown> = {}) {
  return Boolean(canonicalYoutubeVideo(url) || payload.transcriptionId
    || /video|short|reel/i.test(String(payload.format ?? payload.mediaType ?? payload.media_type ?? ""))
    || /(?:\.(?:mp4|mov|webm|m4v)(?:[?#]|$)|\/(?:video|videos|reel|reels|shorts)\/|^https?:\/\/(?:www\.)?(?:vimeo\.com|fb\.watch)\/)/i.test(url ?? ""));
}
