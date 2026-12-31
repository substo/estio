import { REPLAY_SPEECH_MODELS } from "../../ai/model-policy";
export { REPLAY_SPEECH_MODELS };
export type ReplaySpeechModel = typeof REPLAY_SPEECH_MODELS[number];
export const REPLAY_SPEECH_VOICES = ["Kore", "Aoede", "Puck", "Charon"] as const;
