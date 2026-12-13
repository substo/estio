type DraftStore = Pick<Storage, "length" | "key" | "removeItem">;

/** Ask AI can span every subject. Discard its drafts and pending edits for this account and Location. */
export function clearKnowledgeDrafts(storage: DraftStore, userId: string, locationId: string) {
  const prefixes = ["ask-draft", "knowledge-edit"].map(kind => `studio:${kind}:v1:${userId}:${locationId}:`);
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (key && prefixes.some(prefix => key.startsWith(prefix))) storage.removeItem(key);
  }
}
