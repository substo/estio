/** Apple Silicon acceptance check. Uses synthetic speech, the installed RE-USE runtime and the native editor. */
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runNativeProcess } from "../lib/studio/companion/process";
import { checkRecordedExport, finishRecording } from "../lib/studio/companion/recorded-voice";
import { enhanceRecording } from "../lib/studio/companion/take-preview";
import { assembleVideo } from "../lib/studio/video-assembly/assemble";

async function main() {
  const root = await mkdtemp(join(tmpdir(), "estio-voice-check-"));
  const signal = new AbortController().signal;
  try {
    const projectDir = join(root, "project"), clipsDir = join(root, "clips");
    await mkdir(clipsDir);
    const files = ["take-one.wav", "take-two.wav"];
    const cli = async (command:string, args:string[], cwd=root) =>
      (await runNativeProcess({ command, args, cwd, signal, timeoutMs:60_000 })).stdout;
    const lines = ["One clear voice.", "A second line."];
    for (const [i, line] of lines.entries()) {
      await cli("say", ["-o", "speech-" + i + ".aiff", line]);
      const input = join(root, "input-" + i + ".wav");
      await cli("ffmpeg", ["-nostdin", "-v", "error", "-i", "speech-" + i + ".aiff",
        "-f", "lavfi", "-i", "anoisesrc=color=pink:amplitude=0.02:seed=21",
        "-filter_complex", "amix=inputs=2:duration=first:normalize=0", "-ar", "48000", "-ac", "1",
        "-c:a", "pcm_s16le", "-bitexact", input]);
      const original = await readFile(input), preview = join(root, "preview-" + i + ".wav");
      const outputId = crypto.randomUUID();
      const receipt = await enhanceRecording({enhance:i === 0 ? "restore" : "level", outputId,
        inputUrl:"https://fixture.invalid/source", outputUrl:"https://fixture.invalid/output", bytes:original.length},
        signal, async (url,options) => {
          if (url === "https://fixture.invalid/source") return new Response(new Uint8Array(original));
          if (url !== "https://fixture.invalid/output" || options?.method !== "PUT" ||
              new Headers(options.headers).get("If-None-Match") !== "*" || !(options.body instanceof Uint8Array)) throw Error("unsafe_upload");
          await writeFile(preview, options.body);
          return new Response(null);
        });
      const played = await readFile(preview), selected = join(clipsDir, files[i]);
      if (receipt.preview.outputId !== outputId || played.equals(original)) throw Error("missing_preview");
      await finishRecording(preview, selected, "original", root, signal);
      if (!(await readFile(selected)).equals(played)) throw Error("double_processing");
    }
    const result = await assembleVideo({
      script:lines.join("\n\n"), clipsDir, projectDir, editorDocs:root, voiceover:true, music:false,
      voice:{engine:"prerendered", files, recorded:true},
      run:async request => {
        if (request.command === "claude") return {stdout:"",stderr:""};
        if (!["ffprobe","substo"].includes(request.command)) throw Error("Unexpected command");
        return runNativeProcess(request);
      },
    });
    const output = join(projectDir, "review.mp4");
    console.log(await cli("substo", ["clips"], projectDir));
    console.log(await cli("substo", ["export", "--preset", "review", "-o", output], projectDir));
    await checkRecordedExport(projectDir, root, output, files, result.timings, signal);
    try {
      await checkRecordedExport(projectDir, root, output, [...files].reverse(), result.timings, signal);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "recording_missing") throw error;
      console.log("Both recordings verified. Reversed references rejected.");
      return;
    }
    throw Error("Wrong order passed verification.");
  } finally { await rm(root,{recursive:true,force:true}); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
