export type Snooze = { id: string; until: number; inbound: number };
export const snoozeEvent = "conversation-snoozes-changed";

export function snoozeKey(account: string, location: string) {
    return "chat-snooze:v1:" + JSON.stringify([account, location]);
}

export function activeSnoozes(value: unknown, now = Date.now()): Snooze[] {
    if (!Array.isArray(value)) return [];
    return value.filter(s => s && typeof s.id === "string" && s.id.length <= 128 &&
        Number.isSafeInteger(s.until) && s.until > now && s.until <= now + 8 * 86400000 &&
        Number.isSafeInteger(s.inbound) && s.inbound >= 0).slice(0, 100);
}

export function readSnoozes(key: string): Snooze[] {
    try { return activeSnoozes(JSON.parse(localStorage.getItem(key) || "[]")); }
    catch { return []; }
}

export function saveSnoozes(key: string, entries: Snooze[]) {
    if (entries.length > 100) throw new Error("Too many snoozes");
    localStorage.setItem(key, JSON.stringify(entries));
    window.dispatchEvent(new Event(snoozeEvent));
}

// A count catches backdated and equal-time arrivals that a date cutoff misses.
// Keep inaccessible chats out of the result without clearing another scope.
export function resolveSnoozes(entries: Snooze[], counts: Map<string, number>) {
    const woke = entries.filter(s => counts.has(s.id) && counts.get(s.id) !== s.inbound);
    const asleep = new Map(entries.filter(s => counts.get(s.id) === s.inbound).map(s => [s.id, s.until]));
    return { woke, asleep };
}
