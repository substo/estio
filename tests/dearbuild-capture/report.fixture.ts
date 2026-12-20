import type { ReportedNoteEvidence } from "../../lib/build/review-launch-evidence";

// The loopback harness hands off one buffered request. Preserve its header
// values before constructing Fetch headers. Raw duplicates have separate
// Node listener tests because this harness only receives a header map.
export function originalFields(request: Request, wire: Record<string, string>): ReportedNoteEvidence["readOriginal"] {
  const rawHeaders = Object.entries({ ...wire, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https" }).flat();
  return () => ({ request, rawHeaders });
}
