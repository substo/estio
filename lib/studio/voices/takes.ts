import { encodeWav16 } from "./clone-sample";

export const TAKE_RATE = 48000;
export const MAX_SECONDS = 60;
export const MAX_TAKE_BYTES = TAKE_RATE * MAX_SECONDS * 2 + 44;
export const finishes = {
  restore: "RE-USE + level on Mac",
  level: "Level only on Mac",
  original: "Original",
  isolated: "ElevenLabs + level on Mac",
} as const;
export type Finish = keyof typeof finishes;
export type Take = { id: string; original: string; beat: number; finish: Finish };
export type RecordingSetup = { preferenceKey: string; models: Enhancement[]; ready: boolean; installed: boolean; canRestore: boolean; message?: string; hosted: boolean; finish: Finish };
export const models = {
  restore: "NVIDIA RE-USE · Mac",
  level: "Level only · Mac",
  isolated: "ElevenLabs · $0.12/min",
} as const;
export type Enhancement = keyof typeof models;

export function defaultFinish(value: unknown): Finish {
  return value === "original" || value === "level" ? value : "restore";
}

// Accept only our fixed-format WAV. Never trust a browser-supplied duration for metering.
export function takeDuration(data: Uint8Array): number {
  const size = data.length - 44;
  if (size % 2 || size < TAKE_RATE || data.length > MAX_TAKE_BYTES) throw Error("Use 0.5 to 60 seconds of speech.");
  const template = encodeWav16(new Float32Array(0), TAKE_RATE);
  const view = new DataView(template.buffer);
  view.setUint32(4, size + 36, true);
  view.setUint32(40, size, true);
  if (!template.every((v, i) => data[i] === v)) throw Error("Use 48 kHz mono PCM WAV.");
  const input = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let sum = 0;
  for (let i = 44; i < data.length; i += 2) sum += input.getInt16(i, true) ** 2;
  if (Math.sqrt(sum / (size / 2)) < 24) throw Error("The take is silent or too quiet. Check your microphone.");
  return size / (2 * TAKE_RATE);
}

export async function voiceWave(blob: Blob): Promise<File> {
  if (!blob.size || blob.size > 12 * 1024 * 1024) throw Error("Choose an audio file up to 12 MB.");
  const context = new OfflineAudioContext(1, 1, TAKE_RATE);
  const audio = await context.decodeAudioData(await blob.arrayBuffer()).catch(() => null);
  if (!audio || audio.duration > MAX_SECONDS || audio.duration < 0.5) throw Error("Choose a playable recording of 0.5 to 60 seconds.");
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const channel = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / audio.numberOfChannels;
  }
  const bytes = encodeWav16(mono, TAKE_RATE);
  takeDuration(bytes);
  return new File([bytes], "Narration take.wav", { type: "audio/wav" });
}
