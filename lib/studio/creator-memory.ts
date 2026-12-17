import type { AgentDecision } from "./agent-policy";
import type { VideoBriefFields } from "./video-creation-context";
import { brainstormMessage } from "./video-brainstorm";
import { StudioCommandError } from "./command-error";
import { recordLinkId } from "./record-link-policy";

export const memoryKinds = {
  purpose: "What we do and why",
  capability: "What we can do today",
  limit: "Current limitation",
  difference: "What sets us apart",
  experience: "First-hand experience",
  goal: "Future goal",
  preference: "What we like",
  avoid: "What to avoid",
};
export type MemoryKind = keyof typeof memoryKinds;
export type MemoryNote = { id: string; kind: MemoryKind; text: string };
export type MemorySuggestion = Pick<MemoryNote, "kind" | "text">;
export type MemoryState = { version: number; notes: MemoryNote[] };
export type MemoryChange = { version: number } & (
  { action: "forget"; id: string } |
  { action: "save"; id: string | null; kind: MemoryKind; text: string }
);
export const noteLimit = 240;
export const memoryLimit = 12;

export function parseMemoryChange(raw: unknown): MemoryChange {
  const fail = (): never => { throw new StudioCommandError("Check the note and try again."); };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail();
  const { action, version, id, kind, text } = raw as Record<string, unknown>;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0 || version > 2147483647) return fail();
  if (id !== null && (typeof id !== "string" || !recordLinkId(id))) return fail();
  if (action === "forget" && id) return { action, version, id };
  if (action !== "save" || typeof kind !== "string" || !Object.hasOwn(memoryKinds, kind) ||
      typeof text !== "string" || !text.trim() || text.length > noteLimit || /[\x00-\x1f\x7f]/.test(text)) return fail();
  return { action, version, id, kind: kind as MemoryKind, text: text.trim() };
}

// Saved turns can still contain the original generated starter.
const isBrainstormStarter = (message: string) => message === brainstormMessage ||
  message === "Brainstorm three new video ideas for my brand. Use my brief and the saved brand profile. Ask me about missing product details before assuming them.";

// Invalid or overlong optional suggestions must not invalidate an otherwise useful script.
export function readMemorySuggestions(input: unknown, message: string): MemorySuggestion[] {
  if (!Array.isArray(input) || input.length > 3 || isBrainstormStarter(message)) return [];
  return input.flatMap(item => {
    if (!item || typeof item !== "object" || typeof item.kind !== "string" || !Object.hasOwn(memoryKinds, item.kind)
      || typeof item.text !== "string" || !item.text.trim() || item.text.length > noteLimit || !message.includes(item.text)) return [];
    return [{ kind: item.kind as MemoryKind, text: item.text as string }];
  });
}

// Only offer the creator's own words. Never promote model paraphrases, generated prompts,
// video quotes, or the titles of disliked ideas into the workspace's background.
export function memorySuggestions(message: string, decisions: AgentDecision[], brief?: VideoBriefFields, proposed?: MemorySuggestion[]) {
  const choices: Array<Pick<MemoryNote, "kind" | "text">> = [];
  function add(kind: MemoryKind, input?: string) {
    const text = input?.trim().replace(/\s+/g, " ");
    if (text && text.length <= noteLimit && !choices.some(c => c.text === text)) choices.push({ kind, text });
  }
  if (isBrainstormStarter(message)) {
    add("purpose", brief?.example);
    add("preference", brief?.direction.split("\nMy feedback: ")[1]);
  } else {
    for (const note of readMemorySuggestions(proposed, message)) add(note.kind, note.text);
    if (choices.length || brief) return choices;
    for (const { key, basis } of decisions) {
      const index = message.toLowerCase().indexOf(basis.toLowerCase());
      if (index >= 0) add(key === "avoid" || key === "goal" ? key : "preference", message.slice(index, index + basis.length));
    }
    if (!brief && !choices.length) add("preference", message);
  }
  return choices;
}
