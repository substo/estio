import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enhanceRecording } from "./take-preview";
import { z } from "zod";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { LOCAL_CLONE_PATTERN, LOCAL_SPEAKERS } from "../voices/policy";
import { runNativeProcess, type ProcessRunner } from "./process";

export const PREVIEW_TEXT = "Hi, this is how I sound in your videos.";
/** The device request body is bounded at 32 KiB, so the sample is a short mono clip: about 4.6 s at 28 kbps is 16 KB (21 KB as base64). */
export const MAX_PREVIEW_BASE64 = 24000;
const payload = z.object({ voiceId: z.string().uuid(), speaker: z.union([z.enum(LOCAL_SPEAKERS), z.string().regex(LOCAL_CLONE_PATTERN)]), name: z.string().max(80).optional(),
  voiceReference: z.object({ id: z.string().uuid(), audioUrl: z.string().url().max(4000), textUrl: z.string().url().max(4000) }).optional() }).passthrough();

/** Shrink the synthesized MP3 to a short mono clip that fits a device result. */
export async function compressPreview(mp3: Buffer, run: ProcessRunner = runNativeProcess, ffmpeg = process.env.STUDIO_FFMPEG || "/opt/homebrew/bin/ffmpeg"): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "studio-preview-"));
  try {
    await writeFile(join(dir, "in.mp3"), mp3, { mode: 0o600 });
    await run({ command: ffmpeg, args: ["-y", "-loglevel", "error", "-i", "in.mp3", "-t", "4.6", "-ac", "1", "-ar", "22050", "-b:a", "28k", "out.mp3"], cwd: dir, timeoutMs: 60_000, maxOutputBytes: 8192, env: { PATH: `${process.env.PATH ?? ""}:/opt/homebrew/bin` } });
    return await readFile(join(dir, "out.mp3"));
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

export interface VoicePreviewDeps {
  enabled: () => boolean;
  /** The on-device voice model and runtime are installed. */
  ready: (speaker: string) => Promise<boolean>;
  /** `reference` is set for an on-device clone (fetched and cached on this Mac). */
  synth: (speaker: string, text: string, signal: AbortSignal, reference?: { audio: string; text: string }) => Promise<Buffer>;
  reference?: (ref: { id: string; audioUrl: string; textUrl: string }, signal: AbortSignal) => Promise<{ audio: string; text: string }>;
  compress?: (mp3: Buffer) => Promise<Buffer>;
}
/** studio.voice_preview: short TTS samples travel inline. Recorded takes use scoped file transfers and a receipt. */
export function createVoicePreviewHandler(deps: VoicePreviewDeps): StudioJobHandler {
  return async (job, context) => {
    if (job.payload.enhance) {
      if (!deps.enabled()) throw new StudioJobError("local_policy", "Enable processing on this Mac.", false);
      try { return await enhanceRecording(job.payload, context.signal); }
      catch (error) {
        if (context.signal.aborted) throw error;
        throw new StudioJobError("take_preview_failed", "The Mac could not enhance this take.", false);
      }
    }
    const parsed = payload.safeParse(job.payload);
    if (!parsed.success) throw new StudioJobError("invalid_job_payload", "This preview request is invalid.", false);
    if (!deps.enabled()) throw new StudioJobError("local_policy", "Turn on Mac processing in Setup and keep it On.", true, 300);
    const clone = LOCAL_CLONE_PATTERN.test(parsed.data.speaker);
    if (!await deps.ready(parsed.data.speaker)) throw new StudioJobError("voice_model_missing", clone ? "Install \"Qwen3-TTS Base (voice cloning)\" under Devices, then preview again." : "Install the on-device voice model under Devices, then preview again.", false);
    if (clone && (!parsed.data.voiceReference || !deps.reference)) throw new StudioJobError("voice_reference_missing", "This cloned voice's recording is not available. Re-create the voice.", false);
    let audio: Buffer;
    try {
      const reference = clone ? await deps.reference!(parsed.data.voiceReference!, context.signal) : undefined;
      audio = await (deps.compress ?? (b => compressPreview(b)))(await deps.synth(parsed.data.speaker, PREVIEW_TEXT, context.signal, reference));
    }
    catch (error) {
      if (context.signal.aborted) throw error;
      throw new StudioJobError("voice_preview_failed", "The Mac could not generate the preview. Try again.", false);
    }
    const audioBase64 = audio.toString("base64");
    if (audio.length < 300 || audioBase64.length > MAX_PREVIEW_BASE64) throw new StudioJobError("voice_preview_failed", "The Mac could not generate a usable preview. Try again.", false);
    return { preview: { audioBase64, bytes: audio.length, seconds: Math.min(5, Math.round(audio.length * 8 / 28000 * 10) / 10), speaker: parsed.data.speaker } };
  };
}
