export type DiffPart = { type: "same" | "removed" | "added"; text: string };

// A word or one punctuation mark, with the space before it. Leading space never anchors a match on its own.
const TOKEN = /\s*[\p{L}\p{N}_'’-]+|\s*[^\p{L}\p{N}_\s]|\s+$/gu;
/** Beyond this many tokens the quadratic table is not worth it: show the whole passage as replaced. */
const MAX_TOKENS = 1200;

function tokens(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

function merge(parts: DiffPart[]): DiffPart[] {
  const merged: DiffPart[] = [];
  for (const part of parts) {
    const last = merged.at(-1);
    if (last && last.type === part.type) last.text += part.text;
    else merged.push({ ...part });
  }
  return merged;
}

/** Word-level diff (longest common subsequence). Unchanged words keep the new text's spacing, so the result text is exact. */
export function diffWords(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ type: "same", text: before }] : [];
  if (!before) return [{ type: "added", text: after }];
  if (!after) return [{ type: "removed", text: before }];
  const a = tokens(before), b = tokens(after);
  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) return [{ type: "removed", text: before }, { type: "added", text: after }];
  const key = (token: string) => token.trim();
  const table: Uint16Array[] = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = key(a[i]) === key(b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const parts: DiffPart[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (key(a[i]) === key(b[j])) { parts.push({ type: "same", text: b[j] }); i++; j++; }
    else if (table[i + 1][j] >= table[i][j + 1]) { parts.push({ type: "removed", text: a[i] }); i++; }
    else { parts.push({ type: "added", text: b[j] }); j++; }
  }
  while (i < a.length) parts.push({ type: "removed", text: a[i++] });
  while (j < b.length) parts.push({ type: "added", text: b[j++] });
  return merge(parts);
}

export const resultText = (parts: DiffPart[]) => parts.filter(part => part.type !== "removed").map(part => part.text).join("");
/** Exact apart from spacing differences inside unchanged words. */
export const originalText = (parts: DiffPart[]) => parts.filter(part => part.type !== "added").map(part => part.text).join("");
export const hasChanges = (parts: DiffPart[]) => parts.some(part => part.type !== "same");
