/** Client-safe projection of the recorded release. It does not verify the serving process. */
export type Release = { revision: string; at: string };
export function releaseFrom(value: unknown): Release | null {
  const v = value as { revision?: unknown; at?: unknown } | null;
  return v && typeof v.revision === "string" && /^[0-9a-f]{40}$/.test(v.revision) && typeof v.at === "string" && !Number.isNaN(Date.parse(v.at)) ? { revision: v.revision, at: v.at } : null;
}
/** Only an exact revision proves membership in this record. Other revisions need ancestry evidence. */
export function deployed(merge: { sha?: string; at: string }, release: Release | null | undefined): true | null {
  const recorded = releaseFrom(release);
  return recorded && merge.sha === recorded.revision ? true : null;
}
export function mergeWords(merge: { state: string; at: string; sha?: string; reason?: string }, release: Release | null | undefined) {
  if (merge.state === "merged") return deployed(merge, release)
    ? "Merged. Commit matches the recorded release"
    : "Merged. Release inclusion unknown";
  return merge.state === "resolving" ? "Merging: an agent is resolving conflicts" : merge.state === "failed" ? `Merge failed: ${merge.reason ?? "unknown"}` : "Merging…";
}
