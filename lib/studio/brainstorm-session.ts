import type { Pitch } from "./brainstorm-round";
import type { VideoBriefCommand } from "./video-creation-context";

export type Reaction = { id: string; like: boolean };
export type BrainstormSession = { recordId: string; turnIds: string[]; marked: string[]; reactions: Reaction[] };
export type VideoScope = Omit<VideoBriefCommand, "creative"> & { recordId: string; sourceId: string; brainstormRound?: true };

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const recentLimit = 4;
export const feedbackLimit = 600;

// Only identifiers and votes belong in the resume record. Older records have bookmarks but no votes.
export function readBrainstormSession(value: unknown): BrainstormSession | null {
  if (!value || typeof value !== "object") return null;
  const { recordId, turnIds, marked, reactions } = value as Partial<BrainstormSession>;
  if (typeof recordId !== "string" || !uuid.test(recordId) || !Array.isArray(turnIds) || !turnIds.length ||
    !turnIds.every(id => typeof id === "string" && uuid.test(id)) || !Array.isArray(marked)) return null;
  const turns = new Set<string>(turnIds);
  function valid(id: unknown): id is string {
    return typeof id === "string" && turns.has(id.slice(0, 36)) && /^:(?:[0-9]|1[0-9])$/.test(id.slice(36));
  }
  const votes = new Map<string, boolean>();
  if (Array.isArray(reactions)) {
    for (const item of reactions) {
      if (valid(item?.id) && typeof item.like === "boolean") votes.set(item.id, item.like);
    }
  }
  return { recordId, turnIds: [...turns], marked: [...new Set(marked.filter(valid))],
    reactions: Array.from(votes, ([id, like]) => ({ id, like })) };
}

export function changeReaction(reactions: Reaction[], next: Reaction) {
  return [...reactions.filter(item => item.id !== next.id), next];
}

export function reactionMessage(idea: Pitch, like: boolean, feedback: string) {
  const note = like ? "I like this direction. Give me distinct variations." : "Drop this direction and any rewordings. Try different angles.";
  const compose = (pitch: string) => [note, pitch, feedback.trim()].filter(Boolean).join("\n");
  const full = compose(idea.brief);
  return full.length <= 2000 ? full : compose(idea.title + "\n" + idea.text);
}

// Keep the creator's entire message. Fit the newest complete votes first.
export function withRecentReactions(message: string, reactions: Reaction[], titles: ReadonlyMap<string, string>) {
  const recent: string[][] = [];
  const reminder = () => "\nRecent preferences (titles only) " + JSON.stringify(recent);
  for (const { id, like } of reactions.slice(-recentLimit).reverse()) {
    const title = titles.get(id);
    if (!title) continue;
    recent.unshift([like ? "Keep" : "Avoid", title]);
    if (message.length + reminder().length > 2000) recent.shift();
  }
  return recent.length ? message + reminder() : message;
}
