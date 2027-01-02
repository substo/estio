import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { boundedBytes } from "../voices/isolation";
import { MAX_TAKE_BYTES, takeDuration } from "../voices/takes";
import { finishRecording } from "./recorded-voice";

const link = z.string().url().max(4096).refine(value => new URL(value).protocol === "https:");
const request = z.object({
  enhance: z.enum(["restore","level"]), outputId: z.string().uuid(),
  inputUrl: link, outputUrl: link, bytes: z.number().int().min(48044).max(MAX_TAKE_BYTES),
});

// The job result is a receipt only. Never put audio or signed links in the completion journal.
export async function enhanceRecording(payload: unknown, signal: AbortSignal, fetcher = fetch, finish = finishRecording) {
  const p = request.parse(payload);
  const dir = await mkdtemp(join(tmpdir(), "studio-take-"));
  const input = join(dir, "source.wav"), output = join(dir, "finished.wav");
  const transfer = () => ({ redirect: "error" as const, signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]) });
  try {
    const response = await fetcher(p.inputUrl, transfer());
    if (!response.ok) throw Error("missing_take");
    const bytes = await boundedBytes(response.body, p.bytes);
    if (bytes.length !== p.bytes) throw Error("short_take");
    const seconds = takeDuration(bytes);
    await writeFile(input, bytes, { mode: 0o600 });
    await finish(input, output, p.enhance, dir, signal);
    const wav = await readFile(output);
    if (takeDuration(wav) !== seconds) throw Error("changed_length");
    const sent = await fetcher(p.outputUrl, { ...transfer(), method:"PUT",
      headers:{"Content-Type":"audio/wav","If-None-Match":"*"}, body:new Uint8Array(wav) });
    if (!sent.ok) throw Error("upload_failed");
    return { preview: { outputId:p.outputId } };
  } finally { await rm(dir, { recursive:true, force:true }); }
}
