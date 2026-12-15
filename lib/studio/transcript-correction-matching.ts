import { createHash } from "node:crypto";
import type { CorrectionGroup, SpeechPosition, VocabularySource } from "./transcript-correction-policy";

type Phrase = { value: string; folded: string; sound: string; from: number; through: number; length: number };
const letter = /[\p{L}\p{M}\p{N}]+/gu;
const normalize = (text: string) => text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "");
const spellingWeight = 0.62, timingWeight = 0.27, frameWeight = 0.024, frameCap = 8;
const maximumRank = spellingWeight + timingWeight + frameCap * frameWeight;

// A phonetic blocking key narrows edit comparisons. It is not proof of identity.
function phoneticKey(word: string) {
  return word.replace(/ph/g, "f").replace(/[ckq]/g, "k").replace(/[sz]/g, "s").replace(/[vf]/g, "f")
    .replace(/[dt]/g, "t").replace(/[bp]/g, "b").replace(/[aeiouy]/g, "").replace(/(.)\1+/g, "$1");
}

function* phrases(text: string): Generator<Phrase> {
  const tokens = [...text.matchAll(letter)];
  // PostgreSQL uses Unicode characters for substring offsets.
  const characterAt = new Uint32Array(text.length + 1);
  let unit = 0;
  let index = 0;
  for (const character of text) {
    characterAt[unit] = index++;
    unit += character.length;
  }
  characterAt[unit] = index;
  for (let i = 0; i < tokens.length; i++) {
    for (let count = 1; count <= 3 && i + count <= tokens.length; count++) {
      const first = tokens[i], last = tokens[i + count - 1];
      if (count > 1 && !/^[ \t-]+$/.test(text.slice(tokens[i + count - 2].index! + tokens[i + count - 2][0].length, last.index))) break;
      const end = last.index! + last[0].length;
      const value = text.slice(first.index, end);
      const folded = normalize(value).replace(/[ \t-]+/g, "");
      if (folded.length < 5 || folded.length > 32 || !/^[a-z]+$/.test(folded)) continue;
      const sound = phoneticKey(folded);
      if (sound.length >= 2) yield { value, folded, sound, from: characterAt[first.index!], through: characterAt[end], length: count };
    }
  }
}

function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  let next = [...prev];
  for (let i = 1; i <= a.length; i++) {
    next[0] = i;
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(prev[j] + 1, next[j - 1] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1]));
    }
    [prev, next] = [next, prev];
  }
  return prev[b.length];
}

function distanceToSpeech(source: VocabularySource, speech: SpeechPosition) {
  let distance = Infinity;
  for (const { start, end } of source.ranges) {
    distance = Math.min(distance, Math.max(0, start - speech.end, speech.start - end));
  }
  return distance;
}

export function buildCorrectionGroups(input: {
  fingerprint: string; speech: SpeechPosition[]; sources: VocabularySource[];
  excluded?: Array<Pick<CorrectionGroup, "chunkIndex" | "segment" | "from" | "through">>;
}) {
  type Occurrence = { source: VocabularySource; from: number; through: number };
  type Entry = { replacement: string; folded: string; occurrences: Occurrence[]; frames: number };
  const vocabulary = new Map<string, Map<string, Entry>>();
  for (const source of input.sources) {
    const seen = new Set<Entry>();
    for (const phrase of phrases(source.text)) {
      let bucket = vocabulary.get(phrase.sound);
      if (!bucket) vocabulary.set(phrase.sound, bucket = new Map());
      let entry = bucket.get(phrase.value);
      if (!entry) {
        entry = { replacement: phrase.value, folded: phrase.folded, occurrences: [], frames: 0 };
        bucket.set(phrase.value, entry);
      }
      if (seen.has(entry)) continue;
      seen.add(entry);
      entry.occurrences.push({ source, from: phrase.from, through: phrase.through });
      if (source.kind === "slide") entry.frames++;
    }
  }
  const groups: CorrectionGroup[] = [];
  for (const [line, speech] of input.speech.entries()) {
    const excluded = input.excluded?.filter(s => s.chunkIndex === speech.chunkIndex && s.segment === speech.segment);
    for (const phrase of phrases(speech.text)) {
      if (excluded?.some(s => s.from < phrase.through && s.through > phrase.from)) continue;
      const bucket = vocabulary.get(phrase.sound);
      if (!bucket || [...bucket.values()].some(entry => entry.folded === phrase.folded)) continue;
      const choices: CorrectionGroup["choices"] = [];
      for (const entry of bucket.values()) {
        const length = Math.max(phrase.folded.length, entry.folded.length);
        const maxEdits = Math.min(3, Math.floor(length / 3));
        if (Math.abs(phrase.folded.length - entry.folded.length) > maxEdits) continue;
        const edits = editDistance(phrase.folded, entry.folded);
        if (edits > maxEdits) continue;
        let best: Occurrence | undefined;
        let distance = Infinity;
        let score = 0;
        for (const occurrence of entry.occurrences) {
          const gap = distanceToSpeech(occurrence.source, speech);
          const timed = occurrence.source.kind === "slide";
          const support = timed ? Math.min(entry.frames, frameCap) * frameWeight : 0;
          if (timed ? gap > (entry.frames >= 3 ? 32 : 10) : edits > 1) continue;
          const rank = spellingWeight * (1 - edits / length) + support + (timed ? timingWeight * (1 - gap / 45) : 0.08);
          if (rank > score) { best = occurrence; distance = gap; score = rank; }
        }
        if (!best || score < 0.57) continue;
        const { source, from, through } = best;
        const id = createHash("sha256").update(JSON.stringify([
          input.fingerprint, speech.chunkIndex, speech.segment, phrase.from, phrase.through, source.key, from, through,
        ])).digest("hex").slice(0, 32);
        choices.push({ id, replacement: entry.replacement, confidence: score / maximumRank, frames: entry.frames,
          distanceSeconds: Number.isFinite(distance) ? distance : null,
          evidence: { kind: source.kind, version: source.version, key: source.key, from, through, ranges: source.ranges,
            excerpt: Array.from(source.text).slice(Math.max(0, from - 45), through + 45).join("") } });
      }
      const contextFrom = Math.max(0, phrase.from - 90);
      if (choices.length) groups.push({
        line, chunkIndex: speech.chunkIndex, segment: speech.segment, from: phrase.from, through: phrase.through,
        original: phrase.value, contextFrom, context: Array.from(speech.text).slice(contextFrom, phrase.through + 90).join(""),
        choices: choices.sort((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id)).slice(0, 3),
      });
    }
  }
  return groups;
}
