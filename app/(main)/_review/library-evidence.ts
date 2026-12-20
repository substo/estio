/** Private, original-response capability. The source must pin this document,
 * tab, authority and exact rendering publication. Revoke on any observed
 * mismatch, even during a read. Dispose all readers on lifetime abort. */
export type LibraryDocumentSource = (original: Document, lifetime: AbortSignal) => {
  readonly revoked: AbortSignal;
  takeReference(): string | undefined;
  isCurrent(): boolean;
  check(signal: AbortSignal): Promise<boolean>;
} | null;

// No approved private delivery or publication reader exists. Only an absent
// source selects the session-only protocol. A failed source must never do so.
export const libraryDocumentSource: LibraryDocumentSource | null = null;
