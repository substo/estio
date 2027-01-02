import { existsSync } from "node:fs";
import { copyFile, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { takeDuration, type Finish } from "../voices/takes";
import { runNativeProcess, type ProcessRunner } from "./process";

const root = join(homedir(), "Library", "Application Support", "Estio", "StudioCompanion", "reuse-v1");
const ffmpeg = process.env.STUDIO_FFMPEG || "/opt/homebrew/bin/ffmpeg";
export function recordingCapabilities(): {recordings?: 1; enhance?: 1; reuse?: 1} {
  if (!existsSync(ffmpeg)) return {};
  const installed = ["runtime/bin/python", "model.safetensors", "enhance.py", "ready"].every(file => existsSync(join(root, file)));
  return { recordings: 1, enhance: 1, ...(installed ? { reuse: 1 } : {}) };
}

export async function finishRecording(input: string, output: string, finish: Finish, cwd: string,
  signal: AbortSignal, run: ProcessRunner = runNativeProcess) {
  const seconds = takeDuration(await readFile(input));
  if (finish === "original") return copyFile(input, output);
  const base = { cwd, signal, maxOutputBytes: 64 * 1024, env: { HOME: homedir(), PATH: "/opt/homebrew/bin:/usr/bin:/bin", HF_HUB_OFFLINE: "1" } };
  let source = input;
  if (finish === "restore") {
    if (!recordingCapabilities().reuse) throw Error("missing_RE_USE");
    source = input + ".restored.wav";
    await run({ ...base, command: join(root, "runtime/bin/python"), timeoutMs: 60 * 60_000,
      args: ["-I", join(root, "enhance.py"), input, source] });
    if (takeDuration(await readFile(source)) !== seconds) throw Error("invalid_restoration");
  }
  // Measure first. Linear gain preserves pauses and expression. Limit peaks and retain sample count.
  const args = ["-nostdin", "-hide_banner", "-nostats", "-protocol_whitelist", "file", "-f", "wav", "-i", source, "-vn"];
  const { stderr } = await run({ ...base, command: ffmpeg, timeoutMs: 60_000,
    args: [...args, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"] });
  const measured = Number(/"input_i"\s*:\s*"([^"]+)"/.exec(stderr)?.[1]);
  if (!Number.isFinite(measured)) throw Error("inaudible_recording");
  const gain = Math.min(18, -16 - measured);
  const filters = "volume=" + gain + "dB,aresample=192000,alimiter=limit=0.84:level=false:latency=true,aresample=48000,apad,atrim=end_sample=" + Math.round(seconds * 48000);
  await run({ ...base, command: ffmpeg, timeoutMs: 60_000,
    args: [...args, "-af", filters, "-ac", "1", "-c:a", "pcm_s16le", "-bitexact", "-n", output] });
  if (takeDuration(await readFile(output)) !== seconds) throw Error("invalid_finish");
}

// Check the actual mix. A file in the project or a successful editor exit alone proves nothing.
// Compare 8 kHz mono snippets with a short offset search for AAC delay and frame rounding.
export function containsRecording(reference: Buffer, mix: Buffer) {
  const length = Math.floor(reference.length / 2);
  if (length < 1600 || mix.length < reference.length / 2) return false;
  const step = Math.max(1, Math.floor(length / 900));
  for (let offset = -1600; offset <= 1600; offset++) {
    let rr = 0, mm = 0, rm = 0;
    for (let i = 0; i < length; i += step) {
      const r = reference.readInt16LE(i * 2);
      const m = i + offset >= 0 && (i + offset) * 2 + 1 < mix.length ? mix.readInt16LE((i + offset) * 2) : 0;
      rr += r * r; mm += m * m; rm += r * m;
    }
    if (mm > 0.001 * rr && rm > 0.42 * Math.sqrt(rr * mm)) return true;
  }
  return false;
}

export async function checkRecordedExport(projectDir: string, work: string, exported: string, files: string[],
  timings: number[], signal: AbortSignal, run: ProcessRunner = runNativeProcess) {
  if (!files.length || timings.length !== files.length) throw Error("recording_count");
  for (const [i, name] of files.entries()) {
    const file = join(projectDir, name);
    const duration = takeDuration(await readFile(file));
    const pcm = async (path: string, offset: number, tag: string) => {
      const out = join(work, tag + ".pcm");
      await run({ cwd: work, command: ffmpeg, signal, timeoutMs: 60_000, maxOutputBytes: 8192,
        args: ["-nostdin", "-v", "error", "-ss", String(offset), "-i", path, "-map", "0:a:0", "-vn",
          "-t", String(duration), "-ac", "1", "-ar", "8000", "-f", "s16le", "-y", out] });
      return readFile(out);
    };
    if (!containsRecording(await pcm(file, 0, "source"), await pcm(exported, timings[i], "mix"))) throw Error("recording_missing");
  }
}
