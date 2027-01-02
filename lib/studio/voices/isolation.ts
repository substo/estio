import { MAX_TAKE_BYTES, takeDuration } from "./takes";

export async function boundedBytes(stream: ReadableStream<Uint8Array> | null, max = MAX_TAKE_BYTES) {
  if (!stream) throw Error("missing_audio");
  const reader = stream.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > max) { await reader.cancel(); throw Error("oversize_audio"); }
      chunks.push(part.value);
    }
    return Buffer.concat(chunks);
  } finally { reader.releaseLock(); }
}

export async function isolateVoice(input: Uint8Array, key: string, fetcher: typeof fetch = fetch) {
  takeDuration(input);
  const form = new FormData();
  form.set("audio", new Blob([new Uint8Array(input)], {type:"audio/wav"}), "take.wav");
  const response = await fetcher("https://api.elevenlabs.io/v1/audio-isolation", {
    method: "POST", headers: { "xi-api-key": key, Accept: "audio/mpeg" }, body: form,
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "audio/mpeg") throw Error("isolation_failed");
  const data = await boundedBytes(response.body);
  if (data.length < 512 || !(data.toString("ascii",0,3) === "ID3" || (data[0] === 255 && (data[1] & 224) === 224))) throw Error("invalid_audio");
  return data;
}
