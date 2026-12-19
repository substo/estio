// Shared by Product and Saved comments for one Workspace session. Keep only
// revision floors and change signals here.
export function filedCommentObservations() {
  const minimums = new Map<string, number>();
  const listeners = new Set<() => void>();
  let version = 0;
  let pending = 0;
  const changed = () => {
    version++;
    for (const listener of listeners) listener();
  };
  const minimum = (eventId: string) => minimums.get(eventId) ?? 0;
  return {
    minimum,
    remember(eventId: string, revision: number, invalidate = false) {
      if (revision <= minimum(eventId)) return;
      minimums.set(eventId, revision);
      if (invalidate) changed();
    },
    version: () => version,
    pending: () => pending > 0,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    beginChange() { pending++; changed(); },
    endChange() { pending--; changed(); },
    clear() { minimums.clear(); changed(); },
  };
}
